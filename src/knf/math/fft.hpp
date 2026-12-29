#pragma once

#include <span>

namespace knf::fft {
inline constexpr unsigned max_size = 1u << 14;

struct bin {
  float real, imag;
};

// in place, power of two. both directions leave scaling to the caller.
void forward(std::span<bin>) noexcept;
void inverse(std::span<bin>) noexcept;
} // namespace knf::fft
