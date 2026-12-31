#pragma once

#include "knf/dsp/ramp.hpp"

#include <cmath>
#include <cstdint>
#include <limits>
#include <span>

namespace knf::dsp {

struct render_slice {
  double rate, hz, age_ms;
  unsigned frames;
  unsigned elapsed{}, remaining{};
  double duration{1.};
  double bpm{};
  std::int64_t frame{};
  double gate_ms{std::numeric_limits<double>::infinity()};
  std::span<const double> glide{};

  ramp ramp_to(double& current, double target) const noexcept {
    return ramp::to(current, target, frames, remaining);
  }

  // take the short arc when a phase edit crosses the seam.
  ramp turn_to(double& current, double target, bool first) const noexcept {
    if (first) {
      current = target;
    } else if (std::abs(target - current) > .5) {
      current += std::copysign(1., target - current);
    }
    return ramp_to(current, target);
  }
};

} // namespace knf::dsp
