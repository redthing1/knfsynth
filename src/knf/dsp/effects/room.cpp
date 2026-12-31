#include "knf/dsp/effects/room.hpp"
#include "knf/dsp/effects/lagrange.hpp"
#include "knf/dsp/signal.hpp"

#include <bit>
#include <cmath>

namespace knf::dsp {
namespace {

constexpr unsigned count = room_response::paths;
constexpr unsigned stages = room_response::stages;
using field = std::array<double, count>;
using pair = std::array<double, 2>;

constexpr field lengths{.301, .439, .593, .773, .929, 1.059, 1.277, 1.489};
constexpr field scatter_ms{1.13, 1.43, 2.57, 2.09, 4.79, 5.21, 8.89, 7.73};
// Increasingly wide intervals keep each new set of arrivals distinct.
constexpr field spread_ms[stages]{
    {.43, 6.79, 3.17, 9.29, 4.37, 8.11, 1.83, 5.71},
    {13.91, 7.49, 18.67, 1.19, 16.73, 4.57, 11.21, 9.13},
    {23.89, 31.33, 7.93, 36.07, 3.37, 27.71, 14.29, 17.11},
    {48.17, 6.19, 67.37, 34.39, 75.83, 57.23, 19.31, 23.53}
};
constexpr field drift_hz{.671, .393, .279, .529, .223, .367, .191, .307};
constexpr double max_drift = .018;
constexpr unsigned drift_width = 6;
constexpr double largest_ms = 52;
constexpr double longest_path = largest_ms * lengths.back() * (1 + max_drift);
constexpr double max_lead = port(module_kind::room, "time")->maximum;
// the extra path to a side wall is bounded by one room width.
constexpr double wall_span = .89;
constexpr double headroom = .235;
constexpr double widest = wall_span * port(module_kind::room, "wallSpan")->maximum;
constexpr double tallest = headroom * port(module_kind::room, "ceiling")->maximum;
constexpr double extra = std::max({2., widest, 2 * tallest});
constexpr double longest_lead = max_lead + largest_ms * extra;

double room_size(const control_values& m) noexcept {
  return largest_ms * std::exp2(.028 * (m.size() - 100));
}

constexpr unsigned capacity(double ms) {
  return std::bit_ceil(unsigned(ms * .001 * maximum_rate) + 1);
}

template <unsigned Channels, unsigned Length> struct history {
  std::array<std::array<float, Channels>, Length> frames;

  double read(unsigned tick, unsigned ch, unsigned age, unsigned filled) const noexcept {
    return age <= filled ? frames[(tick - age) & (Length - 1)][ch] : 0;
  }

  double tap(
      unsigned tick, unsigned ch, unsigned age, unsigned filled, double drift
  ) const noexcept {
    if (drift == 0) {
      return read(tick, ch, age, filled);
    }
    lagrange_tap<drift_width> position;
    position.place(age * (1 + drift));
    double sample = 0;
    for (unsigned j = 0; j < drift_width; ++j) {
      sample += position.weight[j] * read(tick, ch, position.first + j, filled);
    }
    return sample;
  }

  void write(unsigned tick, unsigned ch, double x) noexcept {
    frames[tick & (Length - 1)][ch] = std::abs(x) < 1e-30 ? 0.f : float(x);
  }

  void add(unsigned tick, unsigned ch, double x) noexcept {
    write(tick, ch, frames[tick & (Length - 1)][ch] + x);
  }
};

struct placement {
  unsigned lead{};
  std::array<unsigned, count> flight{};
  room_stage::arrivals early{};

  bool operator==(const placement&) const = default;
};

struct geometry {
  placement from, to;
  double progress = 1;

  void advance(const placement& target, double step) noexcept {
    if (progress >= 1) {
      if (to == target) {
        return;
      }
      from = to;
      to = target;
      progress = 0;
    }
    progress = std::min(1., progress + step);
  }

  double sample(
      const auto& bank,
      unsigned tick,
      unsigned filled,
      unsigned ch,
      unsigned a,
      unsigned b,
      double drift = 0
  ) const noexcept {
    const double next = bank.tap(tick, ch, b, filled, drift);
    if (progress == 1 || a == b) {
      return next;
    }
    const double old = bank.tap(tick, ch, a, filled, drift);
    return old + progress * (next - old);
  }
};

constexpr double decay_scale = -6907.755278982137; // 60 dB in milliseconds

double crossover(double frequency, double rate) noexcept {
  const double g = std::tan(signal::pi * std::min(.47, frequency / rate));
  return g / (1 + g);
}

struct absorption {
  double bass{}, high{};

  static double lowpass(double input, double step, double& state) noexcept {
    const double delta = step * (input - state);
    const double value = state + delta;
    state += 2 * delta;
    return value;
  }

  double apply(
      double x, const room_response::loss& gain, double low_step, double high_step
  ) noexcept {
    // Two shelves in series. Normalise the first to unity at DC so
    // changing the decay time cannot amplify its stored low frequencies.
    const double low = lowpass(x, high_step, high);
    const double body = gain.mid * low + gain.high * (x - low);
    const double bottom = lowpass(body / gain.mid, low_step, bass);
    return body + (gain.bass - gain.mid) * bottom;
  }
};

struct levels {
  stereo_levels mix;
  std::array<stereo_levels, stages> diffusion{};
  double width{}, cut{}, motion{}, early{}, late{};
  double bass_step{}, high_step{};
  room_response::finishes surfaces{};
  std::array<room_response::loss, count> attenuation{};
  field send{};

  levels() = default;

  levels(const control_values& m, const room_response& space, double rate) noexcept
      : mix(m.mix()), diffusion(space.diffusion), bass_step(space.bass_step),
        high_step(space.high_step), surfaces(space.surfaces), attenuation(space.attenuation) {
    width = .01 * m.width();
    early = space.early_level;
    late = space.late_level;
    cut = 1 - std::exp(-signal::tau * m.cut() / rate);
    motion = .01 * m.motion() * max_drift;

    for (unsigned i = 0; i < count; ++i) {
      const auto level = attenuation[i].mid;
      send[i] = .5 * std::sqrt(1 - level * level);
    }
  }

  bool operator==(const levels&) const = default;

  void approach(const levels& target, double speed) noexcept {
    using signal::smooth;
    mix.approach(target.mix, speed);
    smooth(width, target.width, speed);
    smooth(early, target.early, speed);
    smooth(late, target.late, speed);
    smooth(cut, target.cut, speed);
    smooth(bass_step, target.bass_step, speed);
    smooth(high_step, target.high_step, speed);
    smooth(motion, target.motion, speed * .025);
    for (unsigned i = 0; i < surfaces.size(); ++i) {
      smooth(surfaces[i].level, target.surfaces[i].level, speed);
      smooth(surfaces[i].highs, target.surfaces[i].highs, speed);
    }
    for (unsigned i = 0; i < stages; ++i) {
      diffusion[i].approach(target.diffusion[i], speed);
    }
    for (unsigned i = 0; i < count; ++i) {
      auto& a = attenuation[i];
      const auto& b = target.attenuation[i];
      smooth(a.bass, b.bass, speed);
      smooth(a.mid, b.mid, speed);
      smooth(a.high, b.high, speed);
      smooth(send[i], target.send[i], speed);
    }
  }
};

// a normalized Hadamard rotation redistributes energy without amplifying it.
void scatter(field& x) noexcept {
  for (unsigned width = 1; width < count; width *= 2) {
    for (unsigned base = 0; base < count; base += 2 * width) {
      for (unsigned i = base; i < base + width; ++i) {
        const double a = x[i], b = x[i + width];
        x[i] = a + b;
        x[i + width] = a - b;
      }
    }
  }
  for (auto& v : x) {
    v *= .3535533905932738;
  }
}

// The swell lives on the way in. Each stage scatters the field after
// eight different delays. No extra feedback or change to decay time.
constexpr unsigned diffusion_memory() {
  unsigned samples = 0;
  for (const auto& row : spread_ms) {
    for (double ms : row) {
      samples += unsigned(ms * .001 * maximum_rate) + 1;
    }
  }
  return samples;
}

struct diffusion_stage {
  struct tap {
    unsigned first, end, cursor;
  };

  std::array<tap, count> taps;
  unsigned filled{};

  void prepare(const field& times, double rate, unsigned& offset) noexcept {
    for (unsigned i = 0; i < count; ++i) {
      const auto frames = unsigned(std::round(times[i] * .001 * rate));
      taps[i] = {offset, offset + frames, offset};
      offset += frames;
    }
  }

  void run(field& x, const stereo_levels& gain, float* samples) noexcept {
    if (!gain.wet) {
      filled = 0;
      return;
    }
    field delayed;
    for (unsigned i = 0; i < count; ++i) {
      auto& [first, end, cursor] = taps[i];
      delayed[i] = filled >= end - first ? samples[cursor] : 0.;
      samples[cursor] = float(x[i]);
      cursor = cursor + 1 < end ? cursor + 1 : first;
    }
    filled = std::min(filled + 1, diffusion_memory());
    scatter(delayed);
    for (unsigned i = 0; i < count; ++i) {
      x[i] = gain.dry * x[i] + gain.wet * delayed[i];
    }
  }
};

} // namespace

room_stage::room_stage(const control_values& m, double rate, unsigned lead) noexcept
    : length_ms(room_size(m)),
      source{
          listener.x + reach.x * .01 * m.position(), listener.y - reach.y * .01 * m.distance()
      } {
  // Mirror the source across each wall. Measure the extra distance
  // relative to the dry arrival and the pressure at the listener.
  const double width = wall_span * m.wall_span();
  const double ceiling = headroom * m.ceiling();
  constexpr double floor = .16;
  const auto length = [](double x, double y, double z) {
    return std::sqrt(x * x + y * y + z * z);
  };
  separation = length((source.x - listener.x) * width, source.y - listener.y, 0);
  if (separation == 0) {
    return;
  }
  const auto mirror = [&](unsigned i, double x, double y, double z, double fraction) {
    const double dx = x - listener.x, dy = y - listener.y;
    const double path = length(dx * width, dy, z);
    const double pan = .94 * dx * width / path;
    const double gain = .44 * separation / path;
    if (i < walls) {
      contacts[i] = {listener.x + fraction * dx, listener.y + fraction * dy};
    }
    // reserve zero for an unplaced source even at the lowest sample rate.
    const auto delay = unsigned(std::round((path - separation) * .001 * length_ms * rate));
    early[i] = {
        lead + std::max(1u, delay), gain * std::sqrt(1 - pan), gain * std::sqrt(1 + pan)
    };
  };
  mirror(0, -source.x, source.y, 0, listener.x / (listener.x + source.x));
  mirror(1, 2 - source.x, source.y, 0, (1 - listener.x) / (2 - listener.x - source.x));
  mirror(2, source.x, -source.y, 0, listener.y / (listener.y + source.y));
  mirror(3, source.x, 2 - source.y, 0, (1 - listener.y) / (2 - listener.y - source.y));
  mirror(4, source.x, source.y, 2 * floor, .5);
  mirror(5, source.x, source.y, 2 * ceiling, .5);
}

room_response::room_response(const control_values& m, double rate) noexcept
    : bass_step(crossover(m.bass_freq(), rate)), high_step(crossover(m.damp_freq(), rate)),
      lead(unsigned(std::round(.001 * rate * m.time()))), bass(m.decay() * m.bass_time()),
      decay(m.decay()), treble(decay * std::exp2(-.036 * m.damp())), stage(m, rate, lead) {
  // Centre is the original room. Fade either return at the output so
  // even an inaudible tail can keep ringing or be caught with Freeze.
  const double balance = .01 * m.balance();
  early_level = 1 - std::max(0., balance);
  late_level = 1 + std::min(0., balance);
  for (unsigned i = 0; i < surfaces.size(); ++i) {
    const auto& face = catalog::room_faces[i];
    surfaces[i] = {.level = .01 * m[face.level], .highs = .01 * m[face.highs]};
  }
  for (unsigned i = 0; i < count; ++i) {
    flight[i] = unsigned(std::round(.001 * rate * lengths[i] * stage.length_ms));
    const double distance = decay_scale * flight[i] / rate;
    attenuation[i] = {
        std::exp(distance / bass), std::exp(distance / decay), std::exp(distance / treble)
    };
  }
  // Energy-weighted arrival of the diffused field for the editor.
  for (unsigned i = 0; i < stages; ++i) {
    diffusion[i] = stereo_levels(signal::unit(.01 * m.bloom() * stages - i) * 100);
    const double wet = diffusion[i].wet;
    for (const double ms : spread_ms[i]) {
      rise += wet * wet * ms / count;
    }
  }
}

// Read the actual two shelves at this frequency. Average log loss over
// the eight flight times to get the decay target of the circulating field.
double room_response::decay_at(double frequency, double rate) const noexcept {
  const double t = std::tan(signal::pi * frequency / rate);
  const auto weight = [t](double step) {
    const double w = t * (1 - step) / step;
    return 1 / (1 + w * w);
  };
  const double lo = weight(bass_step), hi = weight(high_step);
  double seconds = 0, log_gain = 0;
  for (unsigned i = 0; i < count; ++i) {
    const auto& a = attenuation[i];
    const double top = a.high / a.mid;
    const double first = hi + (1 - hi) * top * top;
    const double second = lo * a.bass * a.bass + (1 - lo) * a.mid * a.mid;
    log_gain += .5 * std::log(first * second);
    seconds += flight[i] / rate;
  }
  return decay_scale * seconds / log_gain;
}

struct room::storage {
  history<2, capacity(longest_lead)> pre;
  history<count, capacity(std::ranges::max(scatter_ms))> diffuser;
  history<count, capacity(longest_path)> feedback;
  std::array<float, diffusion_memory()> diffusion;
  feedback_guard guard;
  feedback_hold hold;
  std::array<unsigned, count> loop{};

  struct {
    unsigned tick{}, filled{};
    pair bass{};
    std::array<absorption, count> tone{};
    field phase{.13, .58, .94, .44, .21, .69, .31, .84};
    std::array<diffusion_stage, stages> spread{};
    std::array<pair, room_stage::surfaces> surfaces{};
    geometry layout;
    levels gains;
  } state;

  pair bounce(const room_stage::reflection& ray) const noexcept {
    const auto l = pre.read(state.tick, 0, ray.delay, state.filled);
    const auto r = pre.read(state.tick, 1, ray.delay, state.filled);
    // Keep stereo detail while either channel can reach both walls.
    return {(.75 * l + .25 * r) * ray.left, (.25 * l + .75 * r) * ray.right};
  }

  pair arrivals(double step, unsigned outlet, pair& solo) noexcept {
    const auto& layout = state.layout;
    const auto& rays = layout.to.early;
    const bool fading = layout.progress < 1 && layout.from.early != rays;
    if (!fading && !rays.front().delay) {
      return {};
    }
    pair out{};
    for (unsigned i = 0; i < rays.size(); ++i) {
      auto hit = bounce(rays[i]);
      if (fading) {
        const auto from = bounce(layout.from.early[i]);
        for (unsigned ch = 0; ch < 2; ++ch) {
          hit[ch] = std::lerp(from[ch], hit[ch], layout.progress);
        }
      }
      // Filter the moving arrival once. Both the room and the solo tap
      // hear this return, while the diffuse field keeps its own tone.
      const auto& face = state.gains.surfaces[i];
      for (unsigned ch = 0; ch < 2; ++ch) {
        const auto low = absorption::lowpass(hit[ch], step, state.surfaces[i][ch]);
        hit[ch] = face.level * (hit[ch] + (1 - face.highs) * (low - hit[ch]));
        out[ch] += hit[ch];
      }
      if (outlet == first_surface + i) {
        solo = hit;
      }
    }
    return out;
  }

  field enter(pair x, const std::array<unsigned, count>& taps) noexcept {
    auto& [tick, filled, bass, tone, phase, spread, surfaces, layout, gains] = state;
    for (unsigned ch = 0; ch < 2; ++ch) {
      const double high = x[ch] - bass[ch];
      bass[ch] += high * gains.cut;
      pre.write(tick, ch, high * (1 - .5 * gains.cut));
      x[ch] = layout.sample(pre, tick, filled, ch, layout.from.lead, layout.to.lead);
    }

    // four short all-passes per ear spread each arrival into a cluster.
    for (unsigned i = 0; i < count; ++i) {
      auto& current = x[i % 2];
      const double old = diffuser.read(tick, i, taps[i], filled);
      constexpr double amount = .64;
      const double next = old - amount * current;
      diffuser.write(tick, i, current + amount * next);
      current = next;
    }
    field input;
    for (unsigned i = 0; i < count; ++i) {
      input[i] = x[i % 2];
    }
    for (unsigned i = 0; i < stages; ++i) {
      spread[i].run(input, gains.diffusion[i], diffusion.data());
    }
    return input;
  }

  pair reflect(const field& x, double period, double lock, sample_pair* tail) noexcept {
    auto& [tick, filled, bass, tone, phase, spread, surfaces, layout, gains] = state;
    field echoes, returning;
    for (unsigned i = 0; i < count; ++i) {
      double drift = 0;
      if (gains.motion) {
        drift = gains.motion * signal::sine.wrapped(phase[i]);
        phase[i] = signal::fraction(phase[i] + period * drift_hz[i]);
      }
      // At full hold the only operations in the loop are integer delays,
      // permutation and an orthogonal scatter. The field keeps moving.
      double sample = 0;
      if (lock < 1) {
        sample = layout.sample(
            feedback, tick, filled, i, layout.from.flight[i], layout.to.flight[i], drift
        );
      }
      if (lock) {
        sample = std::lerp(sample, feedback.read(tick, i, loop[i], filled), lock);
      }
      echoes[i] = sample;
      returning[i] =
          tone[i].apply(sample, gains.attenuation[i], gains.bass_step, gains.high_step);
      if (lock) {
        returning[i] = std::lerp(returning[i], sample, lock);
      }
    }

    scatter(returning);
    if (tail) {
      // Two orthogonal, unit-length directions in the eight-line return.
      // The six remaining directions keep the body of the room intact.
      *tail = {
          .5 * (returning[0] - returning[3] + returning[4] - returning[7]),
          .5 * (returning[1] + returning[2] - returning[5] - returning[6])
      };
    }
    for (unsigned i = 0; i < count; ++i) {
      feedback.write(tick, i, returning[(i + 3) % count] + (1 - lock) * gains.send[i] * x[i]);
    }
    ++tick;
    filled = std::min(filled + 1, capacity(std::max(longest_lead, longest_path)));
    return {
        echoes[0] - echoes[3] + echoes[4] - echoes[7],
        echoes[1] + echoes[2] - echoes[5] - echoes[6]
    };
  }

  sample_pair replace(
      unsigned tick, sample_pair before, sample_pair after, double lock
  ) noexcept {
    if (lock == 1) {
      return before;
    }
    auto send = guard.process({}, before, after);
    if (lock) {
      send.left = std::lerp(send.left, before.left, lock);
      send.right = std::lerp(send.right, before.right, lock);
    }
    const double l = .5 * (send.left - before.left);
    const double r = .5 * (send.right - before.right);
    const field difference{l, r, r, -l, l, -r, -r, -l};
    // Apply the transpose of the projection, with the same permutation
    // as reflect(). No reader can have reached this write yet.
    for (unsigned i = 0; i < count; ++i) {
      feedback.add(tick, i, difference[(i + 3) % count]);
    }
    return send;
  }
};

room::room() : data(std::make_unique_for_overwrite<storage>()) {}

room::~room() = default;
room::room(room&&) noexcept = default;
room& room::operator=(room&&) noexcept = default;

void room::reset() noexcept {
  // Invalidate all delay lines without touching their samples.
  data->state = {};
  data->guard = {};
  data->hold = {};
}

void room::freeze(bool down) noexcept {
  const auto& state = data->state;
  if (down && !frozen() && state.filled) {
    const auto& layout = state.layout;
    const auto& lengths = layout.progress > .5 ? layout.to.flight : layout.from.flight;
    for (unsigned i = 0; i < count; ++i) {
      const double drift = state.gains.motion * signal::sine.wrapped(state.phase[i]);
      data->loop[i] = unsigned(std::round(lengths[i] * (1 + drift)));
    }
  }
  data->hold.down = down && state.filled;
}

bool room::frozen() const noexcept {
  return data->hold.down;
}

void room::run(
    const control_values& m,
    double rate,
    stereo_block audio,
    feedback_path* path,
    unsigned outlet
) noexcept {
  const room_response space(m, rate);
  const placement target{space.lead, space.flight, space.stage.early};
  const levels desired(m, space, rate);
  auto& state = data->state;
  auto& gain = state.gains;
  if (!state.filled) {
    state.layout.to = target;
    gain = desired;
    unsigned offset = 0;
    for (unsigned i = 0; i < stages; ++i) {
      state.spread[i].prepare(spread_ms[i], rate, offset);
    }
  }

  const bool resizing = state.layout.progress < 1 || state.layout.to != target;
  const bool moving = gain != desired;
  const double speed = moving ? 1 - std::exp(-500. / rate) : 0;
  const double transition = feedback_hold::step(rate);
  const double wall_step = crossover(650, rate);
  std::array<unsigned, count> taps;
  for (unsigned i = 0; i < count; ++i) {
    taps[i] = unsigned(std::round(scatter_ms[i] * rate * .001));
  }

  const auto render = [&](unsigned i, sample_pair* tail) {
    // crossfade delay taps so a resize doesn't pitch-bend a held note.
    if (resizing) {
      state.layout.advance(target, 1 / (rate * .012));
    }
    if (moving) {
      gain.approach(desired, speed);
    }
    const double lock = data->hold.advance(transition);
    const auto input =
        data->enter(frozen() ? pair{} : pair{audio.left[i], audio.right[i]}, taps);
    pair solo{};
    const auto walls = data->arrivals(wall_step, outlet, solo);
    const auto body = data->reflect(input, 1. / rate, lock, tail);
    const double l = body[0] * gain.late + walls[0] * gain.early;
    const double r = body[1] * gain.late + walls[1] * gain.early;
    const double mid = .5 * (l + r);
    const double side = .5 * gain.width * (l - r);
    audio.mix(i, {mid + side, mid - side}, gain.mix);
    if (outlet >= early_outlet && !audio.tap[0].empty()) {
      // compare the two fields before balance. the feedback tap is the
      // signal circulating in the room, distinct from the late output.
      const auto& heard = outlet == early_outlet ? walls : outlet == late_outlet ? body : solo;
      const double centre = .5 * (heard[0] + heard[1]);
      const double spread = .5 * gain.width * (heard[0] - heard[1]);
      audio.tap[0][i] = float(centre + spread);
      audio.tap[1][i] = float(centre - spread);
    }
    return lock;
  };
  const bool listen = outlet == feedback_path::outlet && !audio.tap[0].empty();
  if (!path && !listen) {
    for (unsigned i = 0; i < audio.left.size(); ++i) {
      render(i, nullptr);
    }
  } else {
    data->guard.tune(rate);
    stereo send;
    std::array<sample_pair, quantum> returns;
    std::array<double, quantum> locks;
    for (unsigned start = 0; start < audio.left.size();) {
      const unsigned shortest = std::min(
          {space.flight.front(),
           state.layout.to.flight.front(),
           state.layout.progress < 1 ? state.layout.from.flight.front() : space.flight.front()}
      );
      const auto safe = unsigned(shortest * (1 - max_drift)) - (drift_width / 2 - 1);
      const auto held = frozen() || data->hold.position ? data->loop.front() : safe;
      const unsigned frames =
          std::min({quantum, safe, held, unsigned(audio.left.size()) - start});
      const unsigned tick = state.tick;
      for (unsigned i = 0; i < frames; ++i) {
        locks[i] = render(start + i, &returns[i]);
        send.left[i] = float(returns[i].left);
        send.right[i] = float(returns[i].right);
      }
      if (path) {
        path->process(send, start, frames);
      }
      for (unsigned i = 0; i < frames; ++i) {
        auto value = returns[i];
        if (path) {
          value = data->replace(tick + i, value, {send.left[i], send.right[i]}, locks[i]);
        }
        if (listen) {
          audio.tap[0][start + i] = float(value.left);
          audio.tap[1][start + i] = float(value.right);
        }
      }
      start += frames;
    }
  }

  const auto silence = [](double& sample) {
    if (std::abs(sample) < 1e-30) {
      sample = 0;
    }
  };
  for (auto& x : state.bass) {
    silence(x);
  }
  if (state.layout.progress == 1 && !state.layout.to.early.front().delay) {
    state.surfaces = {};
  } else {
    for (auto& face : state.surfaces) {
      for (auto& x : face) {
        silence(x);
      }
    }
  }
  for (auto& filter : state.tone) {
    silence(filter.high);
    silence(filter.bass);
  }
}

} // namespace knf::dsp
