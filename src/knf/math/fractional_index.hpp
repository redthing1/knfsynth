#pragma once

#include <array>
#include <bit>
#include <cmath>
#include <cstdint>

namespace knf {

struct fractional_index {
  static constexpr double integer_bias = 0x1p52;

  unsigned index;
  double fraction;
};

// table positions are nonnegative and their integer part fits in unsigned.
inline fractional_index split_index(double position) noexcept {
#if defined(__wasm__)
  // avoid a saturating unsigned conversion and back in the wasm tap loop.
  // binary64 has unit spacing at 2^52, so adding a whole index puts its
  // exact bits in the low word. subtract before narrowing the fraction.
  const auto base = std::floor(position);
  const auto bits = std::bit_cast<std::uint64_t>(base + fractional_index::integer_bias);
  return {unsigned(bits), position - base};
#else
  const auto base = unsigned(position);
  return {base, position - base};
#endif
}

// a stereo read advances both clocks on the same grid.
template <std::size_t n>
inline std::array<fractional_index, n> split_indices(
    const std::array<double, n>& phases, double scale
) noexcept {
  std::array<fractional_index, n> result;
  unsigned i = 0;
#if defined(__wasm_simd128__)
  using pair = double __attribute__((vector_size(16)));
  for (; i + 1 < n; i += 2) {
    const auto position = pair{phases[i], phases[i + 1]} * scale;
    const auto base = __builtin_elementwise_floor(position);

    // wasm is little-endian. the low word of each lane holds its index.
    const auto bits =
        std::bit_cast<std::array<std::uint32_t, 4>>(base + fractional_index::integer_bias);
    const auto weight = position - base;
    result[i] = {bits[0], weight[0]};
    result[i + 1] = {bits[2], weight[1]};
  }
#endif
  for (; i < n; ++i) {
    result[i] = split_index(phases[i] * scale);
  }
  return result;
}

} // namespace knf
