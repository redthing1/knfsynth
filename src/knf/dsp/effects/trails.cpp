#include "knf/dsp/effects/trails.hpp"

#include <bit>
#include <utility>

namespace knf::dsp {
namespace {

constexpr auto step_time = port(module_kind::trails, "time");
constexpr double max_seconds = .001 * step_time->maximum * trail_grid::steps;
constexpr unsigned capacity = std::bit_ceil(unsigned(max_seconds * maximum_rate) + quantum);

// At normal rates the lowest edge is 86–94 Hz. A higher rate adds
// finer octaves to the top band. Each stage adds 3 * stride samples.
constexpr unsigned scales(double rate) noexcept {
  unsigned count = 0;
  for (double edge = rate / 4; edge >= 80; edge *= .5) {
    ++count;
  }
  return count;
}

struct bank {
  // One ring of length 8 * stride per stage, laid out consecutively.
  std::array<sample_pair, 8 * (1 << scales(maximum_rate))> history;
  static constexpr unsigned top_stride = 1u << (scales(maximum_rate) - trail_grid::bands + 1);
  std::array<sample_pair, 8 * top_stride> full;
  unsigned tick{}, valid{};

  sample_pair divide(sample_pair& input, unsigned stride) noexcept {
    auto* line = history.data() + 8 * (stride - 1);
    const auto mask = 8 * stride - 1;
    line[tick & mask] = input;
    const auto at = [&](unsigned i) {
      return i * stride <= valid ? line[(tick - i * stride) & mask] : sample_pair{};
    };
    // A symmetric half-band filter. The detail is the exact remainder
    // of the same centred input. No decimation, so moving a hit by one
    // sample moves every output by one sample.
    const auto b = at(2), c = at(3), d = at(4), f = at(6);
    input = {
        .5 * c.left + (9 * (b.left + d.left) - (input.left + f.left)) / 32,
        .5 * c.right + (9 * (b.right + d.right) - (input.right + f.right)) / 32
    };
    return {c.left - input.left, c.right - input.right};
  }
};

// All bands write into one future stereo stream. A message already
// travelling to its beat stays there even if the next note moves.
struct timeline {
  struct frame {
    float left, right;
  };

  std::unique_ptr<frame[]> audio = std::make_unique_for_overwrite<frame[]>(capacity);
  std::array<std::uint64_t, capacity / quantum> page{};
  std::uint64_t now{};
  unsigned mask{};

  void add(unsigned offset, sample_pair x) noexcept {
    const auto at = now + offset;
    const unsigned index = unsigned(at) & mask;
    const auto turn = at / quantum + 1;
    auto& stamp = page[index / quantum];
    if (stamp != turn) {
      stamp = turn;
      std::fill_n(audio.get() + index / quantum * quantum, quantum, frame{});
    }
    audio[index].left += float(x.left);
    audio[index].right += float(x.right);
  }

  sample_pair read(unsigned offset) const noexcept {
    const auto at = now + offset;
    const unsigned index = unsigned(at) & mask;
    if (page[index / quantum] != at / quantum + 1) {
      return {};
    }
    return {audio[index].left, audio[index].right};
  }
};

struct route {
  unsigned arrival{};
  tap_level pan;

  void post(timeline& output, unsigned lag, sample_pair x, double weight) const noexcept {
    if (arrival) {
      const auto [l, r] = pan.pan(x);
      output.add(arrival - lag, {weight * l, weight * r});
    }
  }
};

struct destination {
  route current, next;
  double blend{};

  void aim(unsigned arrival, double spread, bool fresh) noexcept {
    if (blend > 0) {
      return;
    }
    next = {arrival, tap_level(1, spread)};
    if (fresh) {
      current = next;
    } else if (arrival != current.arrival || current.pan.left != next.pan.left) {
      blend = 1;
    }
  }

  void post(timeline& output, unsigned lag, sample_pair x) const noexcept {
    if (blend > 0) {
      current.post(output, lag, x, blend);
      next.post(output, lag, x, 1 - blend);
    } else {
      current.post(output, lag, x, 1);
    }
  }

  void advance(double fade) noexcept {
    if (blend > 0 && (blend -= fade) <= 0) {
      current = next;
      blend = 0;
    }
  }
};

} // namespace

trail_grid::trail_grid(const control_values& m, double rate, double bpm) noexcept
    : octaves(scales(rate)),
      spacing(
          .001 * rate *
          std::clamp(signal::time_ms(m, bpm), step_time->minimum, step_time->maximum)
      ) {
  for (unsigned i = 0; i < bands; ++i) {
    step[i] = unsigned(std::round(m[catalog::trail_bands[i]]));
  }
}

double trail_grid::edge(unsigned band, double rate) const noexcept {
  if (!band) {
    return 0;
  }
  return band > octaves ? rate * .5 : rate / (4u << (octaves - band));
}

struct trails::storage {
  timeline output;
  bank split;
  std::array<destination, trail_grid::bands> destinations{};
  feedback_guard guard;
  feedback_hold hold;
  trail_meter meter;
  unsigned length{};

  sample_pair analyse(
      sample_pair x, const trail_grid& map, double fade, unsigned outlet
  ) noexcept {
    unsigned lag = 0;
    sample_pair heard{};
    const auto post = [&](unsigned band, sample_pair value) {
      auto& peak = meter.peaks[band];
      peak = std::max({peak, std::abs(value.left), std::abs(value.right)});
      if (outlet == feedback_path::outlet + 1 + band) {
        heard = value;
      }
      if (hold.position < 1) {
        destinations[band].post(output, lag, value);
      }
    };
    const unsigned index = split.tick & (split.full.size() - 1);
    split.full[index] = x;
    for (unsigned s = map.octaves, stride = 1; s; --s, stride *= 2) {
      lag += 3 * stride;
      auto detail = split.divide(x, stride);
      if (s >= map.bands) {
        continue;
      }
      // At higher rates combine the extra octaves at a common centre,
      // so a solo of the top band still hears a single high-pass.
      if (s == map.bands - 1 && map.octaves >= map.bands) {
        const auto all = lag <= split.valid
                             ? split.full[(index - lag) & (split.full.size() - 1)]
                             : sample_pair{};
        detail = {all.left - x.left, all.right - x.right};
      }
      // Give each band credit for the time it spent in the filters.
      post(s, detail);
    }
    post(0, x);
    ++split.tick;
    split.valid = std::min(split.valid + 1, unsigned(split.history.size()));
    for (auto& dest : destinations) {
      dest.advance(fade);
    }
    return heard;
  }
};

trails::trails() : data(std::make_unique<storage>()) {}

trails::~trails() = default;
trails::trails(trails&&) noexcept = default;
trails& trails::operator=(trails&&) noexcept = default;

void trails::reset() noexcept {
  data->output.now += capacity;
  data->length = data->split.valid = 0;
  data->destinations = {};
  data->guard = {};
  data->hold = {};
  data->meter = {};
}

trail_meter trails::take_meter() noexcept {
  return std::exchange(data->meter, {});
}

void trails::freeze(bool down) noexcept {
  data->hold.down = down && data->length;
}

bool trails::frozen() const noexcept {
  return data->hold.down;
}

unsigned trails::loop_frames() const noexcept {
  return data->length;
}

void trails::run(
    const control_values& m,
    double rate,
    double bpm,
    stereo_block audio,
    feedback_path* path,
    unsigned outlet
) noexcept {
  const trail_grid grid(m, rate, bpm);
  auto& out = data->output;
  out.mask = std::bit_ceil(unsigned(max_seconds * rate) + quantum) - 1;
  for (unsigned i = 0; i < grid.bands; ++i) {
    const unsigned step = grid.step[i];
    data->destinations[i].aim(
        unsigned(std::round(grid.spacing * step)),
        step % 2 ? -m.spread() : m.spread(),
        !data->length
    );
  }
  if (!frozen()) {
    data->length = unsigned(std::round(grid.spacing * grid.steps));
  }
  const stereo_levels gain(m.mix());
  const double feedback = .01 * m.feedback();
  const double fade = 1 / (.005 * rate);
  const double transition = feedback_hold::step(rate);
  if (path) {
    data->guard.tune(rate);
  }
  // Even at the shortest step the last octave is ready one block early.
  for (unsigned start = 0; start < audio.left.size();) {
    const unsigned count = std::min(quantum, unsigned(audio.left.size()) - start);
    stereo send;
    for (unsigned i = 0; i < count; ++i) {
      const auto wet = out.read(i);
      send.left[i] = float(wet.left);
      send.right[i] = float(wet.right);
    }
    if (path) {
      path->process(send, start, count);
    }
    for (unsigned j = 0; j < count; ++j) {
      const unsigned i = start + j;
      const sample_pair input{audio.left[i], audio.right[i]};
      const auto wet = out.read(0);
      const auto repeats =
          path ? data->guard.process(input, wet, {send.left[j], send.right[j]}) : wet;
      const bool reading_loop = data->hold.position == 1;
      const double held = data->hold.advance(transition);
      if (held > 0) {
        out.add(data->length, {held * wet.left, held * wet.right});
      }
      // While held, listen to the bands in the captured loop. Do not
      // put these analysis samples back on the timeline on release.
      if (reading_loop != (held == 1)) {
        data->split.valid = 0;
      }
      const sample_pair playing{
          (1 - held) * (input.left + feedback * repeats.left),
          (1 - held) * (input.right + feedback * repeats.right)
      };
      auto heard = data->analyse(held == 1 ? wet : playing, grid, fade, outlet);
      ++out.now;
      audio.mix(i, wet, gain);
      if (outlet >= feedback_path::outlet && !audio.tap[0].empty()) {
        if (outlet == feedback_path::outlet) {
          heard = {
              held * wet.left + (1 - held) * feedback * repeats.left,
              held * wet.right + (1 - held) * feedback * repeats.right
          };
        }
        audio.tap[0][i] = float(heard.left);
        audio.tap[1][i] = float(heard.right);
      }
    }
    start += count;
  }
}

} // namespace knf::dsp
