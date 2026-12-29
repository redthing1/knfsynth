#pragma once

#include "knf/dsp/signal.hpp"

#include <array>

namespace knf::dsp {

struct phase_sample {
  double main, side, ring;

  float mix(double value, double spread, const auto& detuned) const noexcept {
    if (spread > 0) {
      value += spread * .5 * (detuned(side) - value);
    }
    return float(value * ring);
  }
};

// use the same blend for ordinary samples and for the change at reset.
template <typename Wave> struct oscillator_voice {
  const Wave& wave;
  double step, side_rate, spread, sub;

  double mix(double main, double low, double side) const noexcept {
    if (sub > 0) {
      main += (low * 1.18 - main * .36) * sub * .01;
    }
    if (spread > 0) {
      main += spread * .5 * (side - main);
    }
    return main;
  }

  double sample(
      double phase, double side, double bass, double rate, unsigned i
  ) const noexcept {
    const double low = sub > 0 ? signal::sine(bass) : 0;
    if (spread > 0) {
      const auto [main, detuned] =
          wave(std::array{phase, signal::fraction(side)}, std::array{rate, side_rate}, i);
      return mix(main, low, detuned);
    }
    return mix(wave(phase, rate, i), low, 0);
  }
};

} // namespace knf::dsp
