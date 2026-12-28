#pragma once

#include "knf/dsp/sources/curve_table.hpp"
#include "knf/dsp/sources/edges.hpp"

#include <array>
#include <cmath>
#include <cstddef>

namespace knf::dsp {

template <bool fold> class curved_wave {
  static double cycle(double p, double w, const auto& sinusoid) noexcept {
    if constexpr (fold) {
      return sinusoid(p + (.235 / .93) * (w - .035) * sinusoid(3 * p));
    }
    const double x = p < w ? .5 * p / w : 1 - .5 * (1 - p) / (1 - w);
    return sinusoid(x) - (4 * w - 2) / signal::pi;
  }

  // shared across voices. construction is independent of the startup
  // order of the shared sine table.
  inline static const curve_table<fold> limited{[](double p, double w) {
    return cycle(p, w, [](double phase) { return std::sin(signal::tau * phase); });
  }};

  static double direct(double p, double step, double w) noexcept {
    double value = cycle(p, w, signal::sine);
    if constexpr (!fold) {
      const double slope = signal::pi * (1 / w - 1 / (1 - w));
      value += edges.periodic(p, step, 0, slope) +
               edges.periodic(signal::fraction(p - w), step, 0, slope);
    }
    return value;
  }

  static double sample(double phase, double step, double w, double threshold) noexcept {
    if (!fold && w == .5) {
      return signal::sine(phase);
    }
    if (step <= threshold) {
      return direct(phase, step, w);
    }

    const double band = limited(phase, step, w);
    if (step >= 1.25 * threshold) {
      return band;
    }
    const double base = direct(phase, step, w);
    return base + 4 * (step / threshold - 1) * (band - base);
  }

public:
  template <std::size_t n>
  std::array<double, n> operator()(
      const std::array<double, n>& phase, const std::array<double, n>& step, double w
  ) const noexcept {
    std::array<double, n> result;
    const double threshold = curve_table<fold>::threshold(w);
    for (unsigned i = 0; i < n; ++i) {
      result[i] = sample(phase[i], step[i], w, threshold);
    }
    return result;
  }
};

} // namespace knf::dsp
