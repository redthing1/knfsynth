#pragma once

#include "knf/dsp/signal.hpp"

namespace knf::dsp {

struct coefficient {
  double real, imag;
};

// interpolate complex amplitudes so crossing half a cycle keeps the phase continuous.
inline coefficient blend(
    double a, double phase_a, double b, double phase_b, double t
) noexcept {
  const double left = a * (1 - t), right = b * t;
  return {
      left * signal::sine(phase_a + .25) + right * signal::sine(phase_b + .25),
      left * signal::sine(phase_a) + right * signal::sine(phase_b)
  };
}

inline double emphasis(double tilt, double odd, unsigned index) noexcept {
  const double slope = std::exp2(tilt * (.006 * std::log2(index + 1)));
  const double parity = 1 + (index % 2 ? -1 : 1) * .0098 * odd;
  return slope * parity;
}

} // namespace knf::dsp
