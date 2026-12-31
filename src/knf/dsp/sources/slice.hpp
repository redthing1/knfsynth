#pragma once

#include "knf/dsp/ramp.hpp"

#include <cstdint>
#include <limits>

namespace knf::dsp {

struct render_slice {
  double rate, hz, age_ms;
  unsigned frames;
  unsigned elapsed{}, remaining{};
  double duration{1.};
  double bpm{};
  std::int64_t frame{};
  double gate_ms{std::numeric_limits<double>::infinity()};

  ramp ramp_to(double& current, double target) const noexcept {
    return ramp::to(current, target, frames, remaining);
  }
};

} // namespace knf::dsp
