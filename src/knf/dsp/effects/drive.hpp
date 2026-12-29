#pragma once

#include "knf/dsp/effects/halfband.hpp"

#include <span>

namespace knf::dsp {

double saturate(int type, double x) noexcept;

struct drive_state {
  oversampler_4x converter;
  oversampler_4x::frame low{};

  void run(const control_values&, double rate, std::span<float>) noexcept;
};

} // namespace knf::dsp
