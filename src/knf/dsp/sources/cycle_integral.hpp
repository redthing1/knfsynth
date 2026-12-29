#pragma once

#include "knf/dsp/signal.hpp"

#include <algorithm>
#include <array>
#include <cmath>

namespace knf::dsp {

// the area and first moment of a cycle over one piece of its phase path.
struct cycle_moment {
  double area, tilt;

  void add(cycle_moment point, double gain) noexcept {
    area += gain * point.area;
    tilt += gain * point.tilt;
  }
};

struct phase_arc {
  double left, right, bend;

  double at(double u) const noexcept {
    return left + u * ((right - left) + (u - 1) * bend);
  }

  // integrate against 1 and (2u-1). all outputs on this clock share the
  // same gauss-legendre points, including the two sides of a band split.
  template <unsigned channels> auto smooth(double upper, const auto& wave) const noexcept {
    using result = std::array<cycle_moment, channels>;
    const auto read = [&](double u) { return wave(signal::fraction(at(u)), u); };

    // bound the advance of the top partial, including possible reversals.
    const double turns = upper * (std::abs(right - left) + std::abs(bend));
    if (turns < .28) {
      constexpr double offset = .28867513459481287;
      const auto a = read(.5 - offset), b = read(.5 + offset);
      result sum;
      for (unsigned k = 0; k < channels; ++k) {
        sum[k] = {.5 * (a[k] + b[k]), offset * (b[k] - a[k])};
      }
      return sum;
    }

    const auto piece = [&](double centre, double width) {
      constexpr double offset = .3872983346207417;
      const auto a = read(centre - offset * width);
      const auto b = read(centre);
      const auto c = read(centre + offset * width);
      result sum;
      for (unsigned k = 0; k < channels; ++k) {
        sum[k] = {(5 * (a[k] + c[k]) + 8 * b[k]) / 18, (5 * offset / 9) * (c[k] - a[k])};
      }
      return sum;
    };
    constexpr double span = .68;
    if (turns < span) {
      return piece(.5, 1.);
    }

    // recenter the tilt on the original interval.
    const unsigned count = 1 + unsigned(std::min(7., turns / span));
    const double width = 1. / count;
    result sum{};
    for (unsigned j = 0; j < count; ++j) {
      const double t = (j + .5) * width;
      const auto point = piece(t, width);
      for (unsigned k = 0; k < channels; ++k) {
        const auto [area, tilt] = point[k];
        sum[k].area += width * area;
        sum[k].tilt += width * ((2 * t - 1) * area + width * tilt);
      }
    }
    return sum;
  }
};

} // namespace knf::dsp
