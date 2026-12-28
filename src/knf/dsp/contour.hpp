#pragma once

#include "knf/patch/material.hpp"

namespace knf::signal {
double contour_position(double travel, double start, contour_mode) noexcept;

double contour(
    const control_values&, const contour_shape&, double age_ms, double gate_ms
) noexcept;
} // namespace knf::signal
