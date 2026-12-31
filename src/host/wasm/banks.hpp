#pragma once

#include "knf/patch/material.hpp"

namespace knf::host {
bool append_banks(std::span<const double>, std::vector<drawing_data>&);
} // namespace knf::host
