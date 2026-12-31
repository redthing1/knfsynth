#pragma once

#include "knf/dsp/signal.hpp"

namespace knf::dsp {

struct air_clock {
  double mix{-1}, position{};
  std::uint32_t tick{};
};

struct coefficient {
  double real, imag;
};

inline coefficient polar(double level, double phase) noexcept {
  return {level * signal::sine(phase + .25), level * signal::sine(phase)};
}

// interpolate complex amplitudes so crossing half a cycle keeps the phase continuous.
inline coefficient blend(
    double a, double phase_a, double b, double phase_b, double t
) noexcept {
  const auto left = polar(a * (1 - t), phase_a), right = polar(b * t, phase_b);
  return {left.real + right.real, left.imag + right.imag};
}

inline double emphasis(double tilt, double odd, unsigned index) noexcept {
  const double slope = std::exp2(tilt * (.006 * std::log2(index + 1)));
  const double parity = 1 + (index % 2 ? -1 : 1) * .0098 * odd;
  return slope * parity;
}

} // namespace knf::dsp
