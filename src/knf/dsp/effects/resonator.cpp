#include "knf/dsp/effects/effect.hpp"
#include "knf/dsp/signal.hpp"

namespace knf::dsp {
namespace {

constexpr double ratios[][limits::modes]{
    {1, 2, 3, 4, 5, 6, 7, 8},
    {1, 1.44, 2.31, 2.99, 4.08, 5.13, 6.2, 7.25},
    {1, 1.594, 2.136, 2.296, 2.653, 2.917, 3.156, 3.501},
    {1, 1.996, 2.714, 3.03, 4.166, 5.43, 6.78, 8.88}
};

} // namespace

double mode_level(double weight, unsigned index, double position) noexcept {
  const double strike = signal::sine(.005 * (index + 1) * (1 + position * .98));
  return weight * (.12 + .88 * std::abs(strike));
}

double resonator_state::excite(double sample) noexcept {
  // advance independent modes together, then sum them in their original order.
  mode_levels output;
  for (unsigned i = 0; i < limits::modes; ++i) {
    const double next_x = x[i] * real[i] - y[i] * imaginary[i] + input[i] * sample;
    const double next_y = y[i] * real[i] + x[i] * imaginary[i];
    output[i] = next_y;

    // limit energy during sustained excitation without shortening quiet tails.
    const double energy = next_x * next_x + next_y * next_y;
    const double scale = 1 / (1 + energy * .00018);
    x[i] = next_x * scale;
    y[i] = next_y * scale;
  }

  double wet = 0;
  for (const double value : output) {
    wet += value;
  }
  return wet;
}

void resonator_state::retune(const tuning& target, double rate) noexcept {
  if (target == current) {
    return;
  }
  current = target;

  const auto& geometry = ratios[int(target.geometry)];

  const double normalization = .123 * std::sqrt(48000 / rate);

  for (unsigned i = 0; i < limits::modes; ++i) {
    const double ratio = geometry[i] * (1 + target.stretch * .00012 * i * i);
    const double frequency = target.pitch * ratio / rate;
    const double ring = target.decay / (1 + i * i * .0045 * target.damping);
    const double radius = std::exp(-6.907755 / (.001 * rate * ring));

    const double level = mode_level(target.weights[i], i, target.position);
    const double rolloff = signal::unit((.49 - frequency) * 16);

    real[i] = radius * signal::sine(frequency + .25);
    imaginary[i] = radius * signal::sine(frequency);
    input[i] = level * rolloff * normalization;
  }
}

void resonator_state::run(
    module_view model, double key, double rate, std::span<float> audio
) noexcept {
  const auto& settings = model.values;
  const double pitch = settings.tune() * std::exp2((key - 60) * settings.key() / 1200);
  const tuning target{
      pitch,
      settings.mode(),
      settings.stretch(),
      settings.damp(),
      settings.decay(),
      settings.position(),
      drawing_as<mode_levels>(model.drawing)
  };
  retune(target, rate);

  const double mix = settings.mix() * .01;
  for (auto& sample : audio) {
    const double wet = excite(sample);
    sample = float(sample + mix * (signal::saturation(wet * .91) - sample));
  }
}

} // namespace knf::dsp
