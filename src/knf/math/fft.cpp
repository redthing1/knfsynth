#include "knf/math/fft.hpp"

#include <array>
#include <bit>
#include <cassert>
#include <cmath>
#include <numbers>
#include <utility>

namespace knf::fft {
namespace {

const auto roots = [] {
  std::array<bin, max_size / 2> result{};
  for (unsigned i = 0; i < result.size(); ++i) {
    const double phase = 2 * std::numbers::pi * i / max_size;
    result[i] = {float(std::cos(phase)), float(std::sin(phase))};
  }
  return result;
}();

template <bool inverse> void transform(std::span<bin> data) noexcept {
  const auto n = unsigned(data.size());
  assert(std::has_single_bit(n) && n <= max_size);
  unsigned reverse = 0;
  for (unsigned i = 1; i < n; ++i) {
    unsigned bit = n / 2;
    while (reverse & bit) {
      reverse ^= bit;
      bit >>= 1;
    }
    reverse |= bit;
    if (i < reverse) {
      std::swap(data[i], data[reverse]);
    }
  }

  for (unsigned width = 2; width <= n; width *= 2) {
    const unsigned half = width / 2;
    const unsigned stride = max_size / width;
    for (unsigned base = 0; base < n; base += width) {
      for (unsigned j = 0; j < half; ++j) {
        const auto [c, s] = roots[j * stride];
        const float y = inverse ? s : -s;
        auto& a = data[base + j];
        auto& b = data[base + j + half];
        const float real = b.real * c - b.imag * y;
        const float imag = b.imag * c + b.real * y;
        b = {a.real - real, a.imag - imag};
        a = {a.real + real, a.imag + imag};
      }
    }
  }
}
} // namespace

void forward(std::span<bin> data) noexcept {
  transform<false>(data);
}

void inverse(std::span<bin> data) noexcept {
  transform<true>(data);
}
} // namespace knf::fft
