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

inline double partial_ratio(
    const control_values& m, unsigned index, double offset, bool selected
) noexcept {
  const double cents =
      offset + m.stretch() * std::log2(index + 1) + (selected ? 100 * m.tune() : 0);
  return (index + 1) * std::exp2((cents + m.cents() + 100 * m.pitch()) / 1200);
}

inline double emphasis(double tilt, double odd, unsigned index) noexcept {
  const double slope = std::exp2(tilt * (.006 * std::log2(index + 1)));
  const double parity = 1 + (index % 2 ? -1 : 1) * .0098 * odd;
  return slope * parity;
}

} // namespace knf::dsp
