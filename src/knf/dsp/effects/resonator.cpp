#include "knf/dsp/effects/resonator.hpp"
#include "knf/dsp/signal.hpp"

#include <algorithm>
#include <cmath>

namespace knf::dsp {
namespace {

constexpr double ratios[][limits::modes]{
    {1, 2, 3, 4, 5, 6, 7, 8},
    {1, 1.44, 2.31, 2.99, 4.08, 5.13, 6.2, 7.25},
    {1, 1.594, 2.136, 2.296, 2.653, 2.917, 3.156, 3.501},
    {1, 1.996, 2.714, 3.03, 4.166, 5.43, 6.78, 8.88}
};

} // namespace

resonator_tuning::resonator_tuning(const control_values& m, double key) noexcept
    : pitch(m.tune() * std::exp2((key - 60) * m.key() / 1200)), geometry(m.mode()),
      stretch(m.stretch()), damping(m.damp()), decay(m.decay()), position(m.position()) {}

resonance resonator_tuning::mode(const mode_shape& shape, unsigned i) const noexcept {
  const double base = ratios[int(geometry)][i] * (1 + stretch * .00012 * i * i);
  const double offset = shape.cents[i];
  const double ratio = offset == 0 ? base : base * std::exp2(offset / 1200);
  const double ring = decay / (1 + i * i * .0045 * damping);
  const double strike = signal::sine(.005 * (i + 1) * (1 + position * .98));
  const double level = shape.levels[i] * (.12 + .88 * std::abs(strike));
  return {pitch * ratio, ring * shape.lengths[i], level};
}

double resonator_state::excite(double sample, mode_values& output) noexcept {
  // advance independent modes together, then sum them in their original order.
  for (unsigned i = 0; i < limits::modes; ++i) {
    const double next_x = x[i] * real[i] - y[i] * imaginary[i] + input[i] * sample;
    const double next_y = y[i] * real[i] + x[i] * imaginary[i];
    output[i] = next_y;

    // limit energy during sustained excitation without shortening quiet tails.
    const double energy = next_x * next_x + next_y * next_y;
    const double scale = 1 / (1 + energy * loss);
    x[i] = next_x * scale;
    y[i] = next_y * scale;
  }

  double wet = 0;
  for (const double value : output) {
    wet += value;
  }
  return wet;
}

void resonator_state::retune(
    const resonator_tuning& target, const mode_shape& drawing, double rate
) noexcept {
  if (target == current && drawing == shape && sample_rate == rate) {
    return;
  }
  current = target;
  shape = drawing;
  sample_rate = rate;

  // excitation and nonlinear loss both accumulate over time.
  const double step = signal::reference_rate / rate;
  const double normalization = .123 * step;
  loss = .00018 * step;
  tail_ms = 0;
  for (unsigned i = 0; i < limits::modes; ++i) {
    const auto mode = current.mode(shape, i);
    const double frequency = mode.frequency / rate;
    const double radius = std::exp(-6.907755 / (.001 * rate * mode.decay));
    const double rolloff = signal::unit((.49 - frequency) * 16);

    real[i] = radius * signal::sine(frequency + .25);
    imaginary[i] = radius * signal::sine(frequency);
    input[i] = mode.level * rolloff * normalization;
    tail_ms = std::max(tail_ms, mode.decay);
  }
}

void resonator_state::run(
    module_view model,
    double key,
    double rate,
    std::span<float> audio,
    unsigned outlet,
    std::span<float> monitor
) noexcept {
  const auto& settings = model.values;
  retune({settings, key}, drawing_as<mode_shape>(model.drawing), rate);

  const double mix = settings.mix() * .01;
  const bool isolate = outlet && outlet <= limits::modes && monitor.size() >= audio.size();
  for (unsigned i = 0; i < audio.size(); ++i) {
    mode_values modes;
    auto& sample = audio[i];
    const double wet = excite(sample, modes);
    sample = float(sample + mix * (signal::saturation(wet * .91) - sample));
    if (isolate) {
      monitor[i] = float(signal::saturation(modes[outlet - 1] * .91));
    }
  }
}

} // namespace knf::dsp
