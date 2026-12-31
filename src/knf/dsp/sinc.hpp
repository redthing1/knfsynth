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

// A playback head moving faster than the recording needs a lower cutoff.
struct playback {
  // Beyond four octaves keep lowering the cutoff but cap the number of taps.
  static constexpr double reach = lobes * (1 + 1.3 * 15);
  double band, radius;

  explicit playback(double speed) noexcept
      : band(1. / (1. + 1.3 * std::max(speed - 1., 0.))),
        radius(std::min(lobes / band, reach)) {}

  void taps(double at, auto add) const noexcept {
    if (band == 1 && at == int(at)) {
      add(int(at), 1.);
      return;
    }
    // Walk the table with a fixed increment. Converting a floating
    // point position for every tap is costly in the audio worklet.
    constexpr int unit = 1 << 16;
    const int first = int(std::ceil(at - radius)), last = int(std::floor(at + radius));
    const int step = int(band * resolution * unit + .5);
    int phase = int((first - at) * step);
    for (int j = first; j <= last; ++j, phase += step) {
      const unsigned x = std::abs(phase);
      const auto k = std::min(x / unit, lobes * resolution - 1);
      const double f = double(x % unit) / unit;
      add(j, band * (kernel[k] + f * (kernel[k + 1] - kernel[k])));
    }
  }
};

} // namespace knf::dsp::sinc
