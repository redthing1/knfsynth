#pragma once

#include "knf/patch/catalog.hpp"

#include <array>
#include <cmath>
#include <complex>

namespace knf::dsp {

// on the wet tap, decouple the gain at dc from the gain at resonance.
// normalise to dc here, leaving the ordinary compensation at the output.
class ladder_bass {
  double ratio{1}, amount{}, frequency{}, step{};

  static double pole(double gain) noexcept {
    // H(s) = (1 + s) / (1 + a*s). set |H(j)| = 1/gain.
    return std::sqrt(2 * gain * gain - 1);
  }

public:
  static double focus(const control_values& m) noexcept {
    return m.bass() * .01 * m.bass_focus();
  }

  static double gain(double feedback, double bass) noexcept {
    return 1 + feedback * bass * .01;
  }

  static std::complex<double> response(
      const control_values& m, double feedback, double relative
  ) noexcept {
    const double balance = gain(feedback, focus(m));
    if (balance == 1) {
      return 1.;
    }
    const std::complex<double> s{0, relative};
    return (1. + s) / (1. + pole(balance) * s);
  }

  void tune(double g) noexcept {
    frequency = g;
    if (amount) {
      const double h = g * (1 - amount);
      step = h / (1 + h);
    }
  }

  void set(double balance) noexcept {
    if (balance != ratio) {
      ratio = balance;
      amount = 1 - 1 / pole(ratio);
      tune(frequency);
    }
  }

  double apply(double sample, double& state) const noexcept {
    if (!amount) {
      // start a live change from the voltage on this tap.
      state = sample;
      return sample;
    }
    const double low = state + step * (sample - state);
    state = 2 * low - state;
    return sample + amount * (low - sample);
  }

  template <std::size_t n>
  std::array<double, n> apply(auto& sides, std::array<double, n> wet) const noexcept {
    for (unsigned i = 0; i < n; ++i) {
      wet[i] = apply(wet[i], sides[i].body);
    }
    return wet;
  }
};

} // namespace knf::dsp
