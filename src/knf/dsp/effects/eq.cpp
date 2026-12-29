#include "knf/dsp/effects/eq.hpp"
#include "knf/dsp/signal.hpp"

#include <algorithm>

namespace knf::dsp {

eq_band::eq_band(const control_values& m, eq_controls ids, double rate) noexcept {
  shape = eq_shape(unsigned(m[ids.shape]));
  const double edge = signal::pi * std::min(.48, m[ids.freq] / rate);
  g = std::tan(edge);
  const double a = signal::gain(m[ids.gain] * m.depth() * .005);
  // Prewarp the lower half-gain point as well as the centre. A narrow
  // bell keeps its audible width as it travels up into the treble.
  const double ratio = g / std::tan(edge * std::exp2(-.5 * m[ids.width]));
  const double width = ratio - 1 / ratio;
  dry = 1;
  if (shape == eq_shape::bell) {
    const bell_gain gain(width, a);
    damping = gain.damping;
    band = gain.band;
    return;
  }

  // Widen a shelf without adding a resonant hump. Opposite gains give
  // reciprocal responses, including the phase through the transition.
  damping = std::sqrt(2 + width * width);
  if (shape == eq_shape::high) {
    dry = a * a;
  }
  const low_shelf shelf(g, shape == eq_shape::low ? a * a : 1 / dry, damping);
  g = shelf.g;
  band = dry * shelf.band;
  low = dry * shelf.low;
}

void eq_band::approach(const eq_band& next, double speed) noexcept {
  signal::smooth(g, next.g, speed);
  signal::smooth(damping, next.damping, speed);
  signal::smooth(dry, next.dry, speed);
  signal::smooth(band, next.band, speed);
  signal::smooth(low, next.low, speed);
  shape = next.shape;
}

std::complex<double> eq_band::response(double tangent) const noexcept {
  const double r = tangent / g;
  const double x = 1 - r * r;
  const double y = damping * r;
  return std::complex{dry * x + low, dry * y + band * r} / std::complex{x, y};
}

void equalizer::run(
    const control_values& m,
    double rate,
    std::span<float> audio,
    unsigned outlet,
    std::span<float> tap
) noexcept {
  const double speed = signal::response_step(rate, 3);
  for (unsigned i = 0; i < stages.size(); ++i) {
    auto& [setting, state] = stages[i];
    const eq_band target(m, eq_bands[i], rate);
    if (setting.g == 0) {
      setting = target;
    }
    const bool solo = !tap.empty() && outlet == i + 2;
    for (unsigned j = 0; j < audio.size(); ++j) {
      setting.approach(target, speed);
      const state_variable_stage filter(setting.g, setting.damping);
      const double x = audio[j];
      const auto [band, low] = filter.advance(x, state);
      audio[j] = float(setting.dry * x + setting.band * band + setting.low * low);
      if (solo) {
        const double centre = setting.damping * band;
        tap[j] = float(
            setting.shape == eq_shape::bell  ? centre
            : setting.shape == eq_shape::low ? low
                                             : x - centre - low
        );
      }
    }
    state.clear_tiny();
  }
  if (!tap.empty() && outlet == 1) {
    std::copy(audio.begin(), audio.end(), tap.begin());
  }
}

} // namespace knf::dsp
