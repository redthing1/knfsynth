#include "knf/dsp/effects/drive.hpp"

namespace knf::dsp {
namespace {

// match the slope of a gaussian-blurred tanh near the origin. the double
// angle identity keeps the bounded approximation within 1.1e-8 of tanh.
double soft(double value, double slope) noexcept {
  const double x = .5 * value / std::sqrt(1 + .5 * slope * slope);
  const auto [n, d] = signal::tanh_fraction(std::clamp(x, -5., 5.));
  return 2 * n * d / (n * n + d * d);
}

double shape(int type, signal::sample_curve p) noexcept {
  switch (type) {
  case 1: {
    // a half-substep gaussian attenuates a local sinusoid by exp(-z).
    // approximate its reciprocal so steep folds stay bounded.
    constexpr double cycles = .23;
    const double spread = .5 * signal::tau * cycles * p.slope;
    const double z = .5 * spread * spread;
    return signal::sine(cycles * p.value) / (1 + z * (1 + z * (.5 + z / 6)));
  }
  case 2: {
    constexpr double bias = .47;
    return soft(p.value * .85 + bias, p.slope * .85) - soft(bias, 0);
  }
  case 3:
    // fit each side to the chord from the centre to the half step.
    p.curvature *= .5;
    return p.clamped(-.8, .8);
  default:
    return soft(p.value, p.slope);
  }
}

} // namespace

double saturate(int type, double x) noexcept {
  return shape(type, {x, 0, 0});
}

void drive_state::run(const control_values& m, double rate, std::span<float> audio) noexcept {
  const double mix = m.mix() * .01;
  if (!mix && converter.dry()) {
    return;
  }

  const double input = signal::gain(m.drive());
  const double output = signal::gain(m.trim());
  const double coefficient = 1 - std::exp(-signal::tau * m.tone() / rate);
  const double step = signal::switch_step(rate);
  const int type = int(m.type());

  // one tone history per phase keeps the original host rate pole.
  // mixing before decimation gives both paths the same phase shift.
  for (auto& sample : audio) {
    const auto points = converter.up(sample);
    oversampler_4x::frame frame;
    for (unsigned i = 0; i < frame.size(); ++i) {
      const auto [x, slope, bend] = points[i];
      const double wet = shape(type, {x * input, slope * input, bend * input});
      low[i] += coefficient * (wet - low[i]);
      frame[i] = x + mix * (low[i] * output - x);
    }
    sample = float(converter.finish(sample, frame, mix > 0, step));
    if (!mix && converter.dry()) {
      converter.retire();
      low = {};
      return;
    }
  }

  converter.clear_tiny_values();
  for (auto& value : low) {
    clear_tiny(value);
  }
}

} // namespace knf::dsp
