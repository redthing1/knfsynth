#include "knf/dsp/effects/room.hpp"
#include "knf/dsp/signal.hpp"

#include <bit>
#include <cmath>

namespace knf::dsp {
namespace {

constexpr unsigned count = room_response::paths;
using field = std::array<double, count>;
using pair = std::array<double, 2>;

constexpr field lengths{.301, .439, .593, .773, .929, 1.059, 1.277, 1.489};
constexpr field scatter_ms{1.13, 1.43, 2.57, 2.09, 4.79, 5.21, 8.89, 7.73};
constexpr double largest_ms = 52;
constexpr double longest_path = largest_ms * lengths.back();
constexpr double max_lead = port(module_kind::room, "time")->maximum;

constexpr unsigned capacity(double ms) {
  return std::bit_ceil(unsigned(ms * .001 * maximum_rate) + 1);
}

template <unsigned Channels, unsigned Length> struct history {
  std::array<std::array<float, Channels>, Length> frames;

  double read(unsigned tick, unsigned ch, unsigned age, unsigned filled) const noexcept {
    return age <= filled ? frames[(tick - age) & (Length - 1)][ch] : 0;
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
      const auto& bank, unsigned tick, unsigned filled, unsigned ch, unsigned a, unsigned b
  ) const noexcept {
    const double next = bank.read(tick, ch, b, filled);
    if (progress == 1 || a == b) {
      return next;
    }
    const double old = bank.read(tick, ch, a, filled);
    return old + progress * (next - old);
  }
};

struct levels {
  stereo_levels mix;
  double width{}, cut{};
  field low{}, high{}, send{};

  levels() = default;

  levels(const control_values& m, const room_response& space, double rate) noexcept
      : mix(m.mix()) {
    width = .01 * m.width();
    cut = 1 - std::exp(-signal::tau * m.cut() / rate);

    for (unsigned i = 0; i < count; ++i) {
      // each line loses 60 dB in the requested time, regardless of its length.
      const double distance = -6907.755278982137 * space.flight[i] / rate;
      low[i] = std::exp(distance / space.decay);
      high[i] = std::exp(distance / space.treble);
      send[i] = .5 * std::sqrt(1 - low[i] * low[i]);
    }
  }

  bool operator==(const levels&) const = default;

  void approach(const levels& target, double speed) noexcept {
    using signal::smooth;
    mix.approach(target.mix, speed);
    smooth(width, target.width, speed);
    smooth(cut, target.cut, speed);
    for (unsigned i = 0; i < count; ++i) {
      smooth(low[i], target.low[i], speed);
      smooth(high[i], target.high[i], speed);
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

} // namespace

room_response::room_response(const control_values& m, double rate) noexcept
    : lead(unsigned(std::round(.001 * rate * m.time()))), decay(m.decay()),
      treble(decay * std::exp2(-.036 * m.damp())) {
  const double scale = largest_ms * std::exp2(.028 * (m.size() - 100));
  for (unsigned i = 0; i < count; ++i) {
    flight[i] = unsigned(std::round(.001 * rate * lengths[i] * scale));
  }
}

struct room::storage {
  history<2, capacity(max_lead)> pre;
  history<count, capacity(std::ranges::max(scatter_ms))> diffuser;
  history<count, capacity(longest_path)> feedback;
  feedback_guard guard;

  struct {
    unsigned tick{}, filled{};
    pair bass{};
    field tone{};
    geometry layout;
    levels gains;
  } state;

  pair enter(pair x, const std::array<unsigned, count>& taps) noexcept {
    auto& [tick, filled, bass, tone, layout, gains] = state;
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
    return x;
  }

  pair reflect(pair x, double damp, sample_pair* tail) noexcept {
    auto& [tick, filled, bass, tone, layout, gains] = state;
    field echoes, returning;
    for (unsigned i = 0; i < count; ++i) {
      const double sample =
          layout.sample(feedback, tick, filled, i, layout.from.flight[i], layout.to.flight[i]);
      echoes[i] = sample;
      const double step = damp * (sample - tone[i]);
      const double low = tone[i] + step;
      tone[i] += 2 * step;
      returning[i] = gains.low[i] * low + gains.high[i] * (sample - low);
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
      feedback.write(tick, i, returning[(i + 3) % count] + gains.send[i] * x[i % 2]);
    }
    ++tick;
    filled = std::min(filled + 1, capacity(std::max(max_lead, longest_path)));
    return {
        echoes[0] - echoes[3] + echoes[4] - echoes[7],
        echoes[1] + echoes[2] - echoes[5] - echoes[6]
    };
  }

  sample_pair replace(unsigned tick, sample_pair before, sample_pair after) noexcept {
    const auto send = guard.process({}, before, after);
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
  // all rings share the validity clock. no need to touch old samples.
  data->state = {};
  data->guard = {};
}

void room::run(
    const control_values& m,
    double rate,
    stereo_block audio,
    feedback_path* path,
    unsigned outlet
) noexcept {
  const room_response space(m, rate);
  const placement target{space.lead, space.flight};
  const levels desired(m, space, rate);
  auto& state = data->state;
  auto& gain = state.gains;
  if (!state.filled) {
    state.layout.to = target;
    gain = desired;
  }

  const bool resizing = state.layout.progress < 1 || state.layout.to != target;
  const bool moving = gain != desired;
  const double speed = moving ? 1 - std::exp(-500. / rate) : 0;
  const double g = std::tan(signal::pi * 2200 / rate);
  const double damp = g / (1 + g);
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
    const auto input = data->enter({audio.left[i], audio.right[i]}, taps);
    const auto [l, r] = data->reflect(input, damp, tail);
    const double mid = .5 * (l + r);
    const double side = .5 * gain.width * (l - r);
    audio.mix(i, {mid + side, mid - side}, gain.mix);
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
    for (unsigned start = 0; start < audio.left.size();) {
      const unsigned shortest = std::min(
          {space.flight.front(),
           state.layout.to.flight.front(),
           state.layout.progress < 1 ? state.layout.from.flight.front() : quantum}
      );
      const unsigned frames =
          std::min({quantum, shortest, unsigned(audio.left.size()) - start});
      const unsigned tick = state.tick;
      for (unsigned i = 0; i < frames; ++i) {
        render(start + i, &returns[i]);
        send.left[i] = float(returns[i].left);
        send.right[i] = float(returns[i].right);
      }
      if (path) {
        path->process(send, start, frames);
      }
      for (unsigned i = 0; i < frames; ++i) {
        auto value = returns[i];
        if (path) {
          value = data->replace(tick + i, value, {send.left[i], send.right[i]});
        }
        if (listen) {
          audio.tap[0][start + i] = float(value.left);
          audio.tap[1][start + i] = float(value.right);
        }
      }
      start += frames;
    }
  }

  const auto silence = [](auto& samples) {
    for (auto& sample : samples) {
      if (std::abs(sample) < 1e-30) {
        sample = 0;
      }
    }
  };
  silence(state.bass);
  silence(state.tone);
}

} // namespace knf::dsp
