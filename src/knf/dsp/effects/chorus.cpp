#include "knf/dsp/effects/chorus.hpp"
#include "knf/dsp/block.hpp"

#include <bit>

namespace knf::dsp {
namespace {

// the device rate can change between preparing and activating a patch.
// reserve once for the longest sweep plus the cubic interpolation stencil.
constexpr unsigned capacity =
    std::bit_ceil(unsigned(chorus_sweep::longest * .001 * maximum_rate) + 4);
constexpr unsigned mask = capacity - 1;
static_assert(port(module_kind::chorus, "time")->minimum * .001 * minimum_rate >= 2);

void smooth(double& value, double target, double amount) noexcept {
  value += amount * (target - value);
  if (std::abs(target - value) < 1e-10) {
    value = target;
  }
}

} // namespace

chorus_settings::chorus_settings(const control_values& m, double sample_rate) noexcept
    : sweep(m), rate(m.rate() / sample_rate),
      high_pass(1 - std::exp(-signal::tau * m.cut() / sample_rate)),
      feedback(m.feedback() * .01), stack(m.type()) {
  // compensate for three decorrelated taps at the output only. keep
  // the feedback path at unity gain before applying the feedback knob.
  const double angle = m.on() ? m.mix() * .0025 : 0;
  dry = signal::sine(.25 - angle);
  wet = signal::sine(angle) * (stack ? std::sqrt(3.) : 1.);
}

void chorus_settings::approach(
    const chorus_settings& target, double travel, double blend
) noexcept {
  smooth(sweep.time, target.sweep.time, travel);
  smooth(sweep.depth, target.sweep.depth, travel);
  smooth(sweep.spread, target.sweep.spread, travel);
  smooth(rate, target.rate, blend);
  smooth(high_pass, target.high_pass, blend);
  smooth(feedback, target.feedback, blend);
  smooth(stack, target.stack, blend);
  smooth(dry, target.dry, blend);
  smooth(wet, target.wet, blend);
}

chorus_channel::chorus_channel() : history(std::make_unique_for_overwrite<float[]>(capacity)) {}

void chorus_channel::reset() noexcept {
  // a reset invalidates all old taps without walking the delay line.
  head = filled = 0;
  phase = low = 0;
}

double chorus_channel::tap(double samples) const noexcept {
  const unsigned whole = unsigned(samples);
  const double t = samples - whole;
  const auto read = [&](unsigned pos) -> double {
    const auto index = pos & mask;
    return index < filled ? history[index] : 0;
  };

  const auto i = head - whole;
  const double a = read(i + 1), b = read(i), c = read(i - 1), d = read(i - 2);
  // the cubic weights have absolute sum at most 1.25. the feedback
  // control keeps even a moving tap strictly below unity loop gain.
  const double u = c - a;
  const double v = 2 * a - 5 * b + 4 * c - d;
  const double w = 3 * (b - c) + d - a;
  return b + .5 * t * (u + t * (v + t * w));
}

void chorus_channel::run(
    const control_values& model, bool right, double sample_rate, std::span<float> audio
) noexcept {
  if (!model.on() && (!filled || !current.wet)) {
    reset();
    return;
  }

  const chorus_settings target(model, sample_rate);
  if (!filled) {
    current = target;
  }
  const double ms = sample_rate * .001;
  const bool moving = current != target;
  const double travel = moving ? 1 - std::exp(-1 / (24 * ms)) : 0;
  const double blend = moving ? 1 - std::exp(-1 / (2 * ms)) : 0;

  for (auto& sample : audio) {
    if (moving) {
      current.approach(target, travel, blend);
    }
    const auto voice = [&](unsigned i) {
      return tap(ms * current.sweep.delay(i, phase, right));
    };
    double wet = voice(0);
    if (current.stack > 0) {
      wet += current.stack * ((wet + voice(1) + voice(2)) / 3 - wet);
    }

    const double difference = sample - low;
    low += current.high_pass * difference;
    const double high = difference * (1 - .5 * current.high_pass);
    const double next = high + wet * current.feedback;
    history[head] = std::abs(next) < 1e-30 ? 0.f : float(next);
    head = (head + 1) & mask;
    filled = std::min(filled + 1, capacity);
    phase = signal::fraction(phase + current.rate);

    sample = float(sample * current.dry + current.wet * wet);
  }
  if (std::abs(low) < 1e-30) {
    low = 0;
  }
}

} // namespace knf::dsp
