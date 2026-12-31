#include "knf/dsp/effects/chorus.hpp"

#include <bit>

namespace knf::dsp {
namespace {

// the device rate can change between preparing and activating a patch.
// reserve once for the longest sweep plus the cubic interpolation stencil.
constexpr unsigned capacity =
    std::bit_ceil(unsigned(chorus_sweep::longest * .001 * maximum_rate) + 4);
constexpr unsigned mask = capacity - 1;
static_assert(port(module_kind::chorus, "time")->minimum * .001 * minimum_rate >= 2);

} // namespace

chorus_sweep::positions chorus_sweep::pairs(double cycles, bool right) const noexcept {
  // Each slow sweep carries a lighter, faster ripple. Give each pair
  // its own speeds and a common clock, so the plot can follow exactly.
  struct motion {
    unsigned slow, fast;
    double start, width;
  };

  constexpr motion paths[trio]{
      {91, 613, .14, .93}, {119, 827, .47, -.67}, {151, 1039, .82, .79}
  };
  const double clock = cycles / period;
  positions times;
  for (unsigned i = 0; i < trio; ++i) {
    const auto& path = paths[i];
    const double side = (right ? spread : -spread) * path.width;
    const double slow = signal::sine(clock * path.slow + path.start + side);
    const double fast = signal::sine(clock * path.fast - path.start - side);
    const double shift = .92 * slow + .08 * fast;
    // As one line lengthens the other shortens by the same amount.
    times[i] = start(i, ensemble) + depth * (1 + shift);
    times[i + trio] = start(i + trio, ensemble) + depth * (1 - shift);
  }
  return times;
}

chorus_settings::chorus_settings(
    const control_values& m, double sample_rate, double bpm
) noexcept
    : sweep(m), rate(std::min(.5, signal::rate_hz(m, bpm) / sample_rate)),
      high_pass(1 - std::exp(-signal::tau * m.cut() / sample_rate)),
      feedback(m.feedback() * .01), trio(sweep.voices(m) == sweep.trio),
      ensemble(sweep.voices(m) == sweep.ensemble),
      // Compensate for decorrelated taps only outside the feedback loop.
      trim(std::sqrt(double(chorus_sweep::voices(m)))), gain(m.mix(), trim) {}

chorus::line::line() : history(std::make_unique_for_overwrite<float[]>(capacity)) {}

void chorus::reset() noexcept {
  // a reset invalidates all old taps without walking the delay line.
  head = filled = turn = 0;
  phase = 0;
  left.low = right.low = {};
}

double chorus::tap(const line& channel, double samples) const noexcept {
  const unsigned whole = unsigned(samples);
  const double t = samples - whole;
  // most taps see four adjacent samples of valid history. handle startup
  // and the wrap outside the common interpolation path.
  const auto i = (head - whole - 2) & mask;
  const auto* data = channel.history.get();
  double a, b, c, d;
  if (i + 3 < filled) {
    a = data[i + 3];
    b = data[i + 2];
    c = data[i + 1];
    d = data[i];
  } else {
    const auto read = [&](unsigned pos) {
      return (pos & mask) < filled ? data[pos & mask] : 0.f;
    };
    a = read(i + 3);
    b = read(i + 2);
    c = read(i + 1);
    d = read(i);
  }
  // the cubic weights have absolute sum at most 1.25. the feedback
  // control keeps even a moving tap strictly below unity loop gain.
  const double u = c - a;
  const double v = 2 * a - 5 * b + 4 * c - d;
  const double w = 3 * (b - c) + d - a;
  return b + .5 * t * (u + t * (v + t * w));
}

void chorus::run(
    const control_values& model, double sample_rate, stereo_block audio, double bpm
) noexcept {
  const chorus_settings target(model, sample_rate, bpm);
  if (!filled) {
    current = target;
  }
  const double ms = sample_rate * .001;
  const bool moving = current != target;
  const double travel = moving ? 1 - std::exp(-1 / (24 * ms)) : 0;
  const double blend = moving ? 1 - std::exp(-1 / (2 * ms)) : 0;

  for (unsigned i = 0; i < audio.left.size(); ++i) {
    if (moving) {
      using signal::smooth;
      smooth(current.sweep.time, target.sweep.time, travel);
      smooth(current.sweep.depth, target.sweep.depth, travel);
      smooth(current.sweep.spread, target.sweep.spread, travel);

      smooth(current.rate, target.rate, blend);
      smooth(current.high_pass, target.high_pass, blend);
      smooth(current.feedback, target.feedback, blend);
      smooth(current.trio, target.trio, blend);
      smooth(current.ensemble, target.ensemble, blend);
      smooth(current.trim, target.trim, blend);
      current.gain.approach(target.gain, blend);
    }

    const auto l = process(left, audio.left[i], false, ms);
    const auto r = process(right, audio.right[i], true, ms);
    audio.mix(i, {l, r}, current.gain, current.trim);
    head = (head + 1) & mask;
    filled = std::min(filled + 1, capacity);
    phase += current.rate;
    if (phase >= 1) {
      phase -= 1;
      turn = (turn + 1) % chorus_sweep::period;
    }
  }

  for (auto* channel : {&left, &right}) {
    for (auto& level : channel->low) {
      if (std::abs(level) < 1e-30) {
        level = 0;
      }
    }
  }
}

double chorus::process(line& channel, float sample, bool is_right, double ms) const noexcept {
  const auto voice = [&](unsigned i) {
    return tap(channel, ms * current.sweep.delay(i, phase, is_right));
  };
  const double single = current.ensemble < 1 ? voice(0) : 0;
  double wet = single;
  if (current.trio > 0) {
    wet += current.trio * ((single + voice(1) + voice(2)) / 3 - single);
  }
  if (current.ensemble > 0) {
    const auto delays = current.sweep.pairs(turn + phase, is_right);
    double sum = 0;
    for (const double delay : delays) {
      sum += tap(channel, ms * delay);
    }
    wet += current.ensemble * (sum / delays.size() - single);
  }

  // Six lines can add almost coherently in the bass. Steepen the low
  // cut on their input so they leave the fundamental in the dry path.
  const auto high_pass = [&](double x, double& low) {
    const double difference = x - low;
    low += current.high_pass * difference;
    return difference * (1 - .5 * current.high_pass);
  };
  const double high = high_pass(sample, channel.low[0]);
  const double light = high_pass(high, channel.low[1]);
  const double next = high + current.ensemble * (light - high) + wet * current.feedback;
  channel.history[head] = std::abs(next) < 1e-30 ? 0.f : float(next);
  return wet;
}

} // namespace knf::dsp
