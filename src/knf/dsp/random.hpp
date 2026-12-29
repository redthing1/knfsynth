#pragma once

#include <cstdint>

namespace knf::dsp {

struct noise_random {
  std::uint32_t seed{}, bits{};

  double next() noexcept {
    bits = bits * 1664525u + 1013904223u;
    return std::int32_t(bits) / 2147483648.;
  }
};

} // namespace knf::dsp
