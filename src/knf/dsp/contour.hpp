#pragma once

#include "knf/patch/material.hpp"

namespace knf::signal {
double contour_position(double travel, double start, contour_mode) noexcept;

double contour_level(const contour_shape&, double at, contour_mode) noexcept;

double contour(
    const control_values&, const contour_shape&, double held_ms, double release_ms
) noexcept;
} // namespace knf::signal
