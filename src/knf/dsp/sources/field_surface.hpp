#pragma once

#include "knf/dsp/signal.hpp"
#include <array>

namespace knf::dsp {

// keep the surface fixed as the player changes speed or direction.
// every band meets the same ridges but introduces fresh noise.
class field_surface {
  struct layer {
    unsigned seed, count;
    double weight;

    double at(double position) const noexcept {
      const double x = position * count;
      const unsigned i = unsigned(x);
      const double left = signal::dice(seed + i % count);
      const double right = signal::dice(seed + (i + 1) % count);
      return 2 * (left + (right - left) * signal::smoothstep(x - i)) - 1;
    }
  };

  std::array<layer, 3> layers{};
  unsigned used{};
  double variance{};

public:
  // a stopped hand keeps the spectrum without an imprint of the last ridge.
  static double depth(double ridges, double speed) noexcept {
    return .01 * ridges * signal::unit(4 * speed);
  }

  field_surface(unsigned seed, double step) noexcept {
    // fade the finest detail first as its spacing approaches one sample.
    for (const unsigned count : {47u, 263u, 1459u}) {
      const double weight = .64 * signal::unit(2 - 5 * step * count);
      if (!weight) {
        break;
      }
      layers[used++] = {seed * 11939u + 8191u * count, count, weight};
      // integrated variance of a smoothstep between two uniform [-1, 1] heights.
      variance += (26. / 105) * weight * weight;
    }
  }

  double pressure(double position, double amount) const noexcept {
    double height = 0;
    for (unsigned i = 0; i < used; ++i) {
      height += layers[i].weight * layers[i].at(position);
    }

    // square the pressure for brief catches. approximate the fourth moment
    // of the summed bumps to keep the average power steady.
    const double lift = std::max(0., 1 + amount * height);
    const double energy = amount * amount * variance;
    return lift * lift / std::sqrt(1 + 6 * energy + 3 * energy * energy);
  }
};

} // namespace knf::dsp
