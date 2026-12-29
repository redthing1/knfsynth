#pragma once

#include "knf/dsp/signal.hpp"

#include <algorithm>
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

  // use two or three gauss-legendre points. bound the number of turns
  // of its highest partial, including a possible reversal inside this arc.
  cycle_moment smooth(double upper, const auto& wave) const noexcept {
    const double turns = upper * (std::abs(right - left) + std::abs(bend));
    const auto read = [&](double u) { return wave.read(signal::fraction(at(u))); };
    if (turns < .28) {
      constexpr double offset = .28867513459481287;
      const double a = read(.5 - offset), b = read(.5 + offset);
      return {.5 * (a + b), offset * (b - a)};
    }

    constexpr double offset = .3872983346207417;
    const auto piece = [&](double centre, double width) {
      const double a = read(centre - offset * width), b = read(centre),
                   c = read(centre + offset * width);
      return cycle_moment{(5 * (a + c) + 8 * b) / 18, (5 * offset / 9) * (c - a)};
    };
    constexpr double span = .68;
    if (turns < span) {
      return piece(.5, 1.);
    }

    // when moments are combined, recenter the tilt on the original interval.
    const unsigned count = 1 + unsigned(std::min(7., turns / span));
    const double width = 1. / count;
    cycle_moment sum{};
    for (unsigned j = 0; j < count; ++j) {
      const double t = (j + .5) * width;
      const auto [area, tilt] = piece(t, width);
      sum.area += width * area;
      sum.tilt += width * ((2 * t - 1) * area + width * tilt);
    }
    return sum;
  }
};

} // namespace knf::dsp
