#pragma once

#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/slice.hpp"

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
  double step, side_rate, spread;
  ramp sub{};

  bool has_sub() const noexcept {
    return sub.start || sub.step;
  }

  ramp main_gain() const noexcept {
    const double direct = 1. - spread * .5;
    return {direct * (1. - .0036 * sub.start), -direct * .0036 * sub.step};
  }

  double mix(double main, double low, double side, unsigned i) const noexcept {
    if (has_sub()) {
      main += (low * 1.18 - main * .36) * sub(i) * .01;
    }
    if (spread > 0) {
      main += spread * .5 * (side - main);
    }
    return main;
  }

  double sample(
      double phase, double side, double bass, double rate, unsigned i
  ) const noexcept {
    const double low = has_sub() ? signal::sine(bass) : 0;
    if (spread > 0) {
      const auto [main, detuned] =
          wave(std::array{phase, signal::fraction(side)}, std::array{rate, side_rate}, i);
      return mix(main, low, detuned, i);
    }
    return mix(wave(phase, rate, i), low, 0, i);
  }
};

} // namespace knf::dsp
