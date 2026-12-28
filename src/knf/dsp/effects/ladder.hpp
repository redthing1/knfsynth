#pragma once

#include "knf/dsp/signal.hpp"

#include <complex>

namespace knf::dsp {

inline double ladder_drive(const control_values& m) noexcept {
  return .35 * signal::gain(m.push());
}

inline unsigned ladder_tap(const control_values& m) noexcept {
  return m.poles() == 0 ? 1 : m.poles() == 1 ? 2 : 3;
}

inline double ladder_gain(const control_values& m, double feedback) noexcept {
  return signal::gain(m.trim()) * (1 + feedback * m.bass() * .01);
}

// both ladders close the loop at the fourth stage, even at the shallower taps.
inline std::complex<double> ladder_transfer(
    double ratio, double feedback, unsigned tap
) noexcept {
  const auto pole = 1. / std::complex<double>{1., ratio};
  const auto second = pole * pole;
  const auto fourth = second * second;
  const auto output = tap == 1 ? second : tap == 2 ? second * pole : fourth;
  return output / (1. + feedback * fourth);
}

} // namespace knf::dsp
