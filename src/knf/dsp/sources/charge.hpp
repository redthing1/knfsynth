#pragma once

#include "knf/dsp/sources/trajectory.hpp"

#include <cmath>

namespace knf::dsp {

// charge changes the segments between the existing edges. each stop
// keeps its dc and mean square before bandlimiting, even under warp.
struct cycle_charge {
  struct rise {
    double gain, bow;

    cycle_edges edges(double width, double slope) const noexcept {
      return {width, -2 * gain, 0, gain * slope, bow};
    }
  };

  struct shelf {
    double reset, split, slope;

    cycle_edges edges(double width, const rise* ramp) const noexcept {
      cycle_edges pulse{width, reset, split, slope};
      if (ramp) {
        pulse.reset -= 2 * ramp->gain;
        pulse.bow = ramp->bow;
      }
      return pulse;
    }
  };

  rise saw;
  shelf square, overlay;

  static rise ramp(double w, double amount) noexcept {
    // the squared ramp brings the tail to rest at 20% and turns it
    // back above that. account for its overlap with the warp triangle.
    const double tilt = .5 - w;
    const double power = 1. / 3 - tilt * tilt;
    const double pull = 2.5 * amount;
    const double extra = 4 * pull * (tilt * w * (1 - w) / 3 + pull / 45);
    const double gain = std::sqrt(power / (power + extra));
    return {gain, -4 * gain * pull};
  }

  static shelf pulse(double w, double level, double amount) noexcept {
    // tilt only the upper shelf about its midpoint.
    const double scale = level / std::sqrt(1 + (1 - w) * amount * amount / 3);
    const double fall = -scale * (1 - w) * amount;
    return {-scale + fall, scale + fall, -2 * fall / w};
  }
};

} // namespace knf::dsp
