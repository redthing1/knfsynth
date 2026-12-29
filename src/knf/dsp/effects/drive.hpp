#pragma once

#include "knf/dsp/effects/chebyshev.hpp"
#include "knf/dsp/effects/halfband.hpp"
#include "knf/dsp/effects/wet_meter.hpp"

#include <limits>
#include <span>

namespace knf::dsp {

void drive_transfer(
    const control_values&, std::span<float> output, double peak = 0, double span = 1
) noexcept;

struct input_range {
  float low{std::numeric_limits<float>::max()};
  float high{std::numeric_limits<float>::lowest()};

  wet_meter levels;

  void include(input_range other) noexcept {
    low = std::min(low, other.low);
    high = std::max(high, other.high);
    levels.include(other.levels);
  }
};

struct drive_state {
  input_range range;
  oversampler_4x converter;
  oversampler_4x::frame low{};

  struct shelves {
    double bass{}, treble{};
  };

  shelves before, after;
  double tilt{};
  chebyshev harmonics;

  void run(const control_values&, double rate, std::span<float>, bool measure = false) noexcept;
};

} // namespace knf::dsp
