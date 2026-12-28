#pragma once

#include "knf/patch/cycle_kernel.hpp"

namespace knf::table {

// the inverse transform compensates the frequency response of these taps.
extern const cycle_kernel::bank reconstruction;

} // namespace knf::table
