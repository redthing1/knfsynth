#pragma once

#include "knf/dsp/signal.hpp"

namespace knf::dsp::sinc {

inline constexpr unsigned lobes = 10, resolution = 1024;
inline const auto kernel = [] {
  std::array<double, lobes * resolution + 1> result{1};
  for (unsigned i = 1; i < result.size(); ++i) {
    const double x = signal::pi * i / resolution;
    const double w = .42 + .5 * std::cos(x / lobes) + .08 * std::cos(2 * x / lobes);
    result[i] = w * std::sin(x) / x;
  }
  return result;
}();

// Positions are in input samples. Widen the filter for downward rate
// conversion and leave the choice of boundary conditions to each reader.
inline double weight(double distance, double band) noexcept {
  const double x = std::abs(distance) * band * resolution;
  const auto j = std::min(unsigned(x), lobes * resolution - 1);
  return kernel[j] + (x - j) * (kernel[j + 1] - kernel[j]);
}

} // namespace knf::dsp::sinc
