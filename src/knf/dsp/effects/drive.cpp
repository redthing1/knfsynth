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

struct drive_curve {
  int type;
  double input, output, mix;

  explicit drive_curve(const control_values& m) noexcept
      : type(int(m.type())), input(signal::gain(m.drive())), output(signal::gain(m.trim())),
        mix(m.mix() * .01) {}

  double wet(signal::sample_curve p) const noexcept {
    return shape(type, {input * p.value, input * p.slope, input * p.curvature});
  }

  double blend(double dry, double shaped) const noexcept {
    return dry + mix * (shaped * output - dry);
  }
};

} // namespace

void drive_transfer(const control_values& m, std::span<float> output) noexcept {
  if (output.size() < 2) {
    return;
  }

  // the static response has no slew. the tone pole settles to the shaped value.
  const drive_curve curve(m);
  for (std::size_t i = 0; i < output.size(); ++i) {
    const double x = 2. * i / (output.size() - 1) - 1;
    output[i] = float(curve.blend(x, curve.wet({x, 0, 0})));
  }
}

void drive_state::measure(std::span<const float> input) noexcept {
  for (const float value : input) {
    range.include({value, value});
  }
}

void drive_state::run(const control_values& m, double rate, std::span<float> audio) noexcept {
  if (!m.mix() && converter.dry()) {
    return;
  }

  const drive_curve curve(m);
  const double coefficient = 1 - std::exp(-signal::tau * m.tone() / rate);
  const double step = signal::switch_step(rate);

  // one tone history per phase keeps the original host rate pole.
  // mixing before decimation gives both paths the same phase shift.
  for (auto& sample : audio) {
    const auto points = converter.up(sample);
    oversampler_4x::frame frame;
    for (unsigned i = 0; i < frame.size(); ++i) {
      low[i] += coefficient * (curve.wet(points[i]) - low[i]);
      frame[i] = curve.blend(points[i].value, low[i]);
    }
    sample = float(converter.finish(sample, frame, curve.mix > 0, step));
    if (!curve.mix && converter.dry()) {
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
