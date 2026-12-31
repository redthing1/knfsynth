#pragma once

#include <bit>
#include <cmath>
#include <cstdint>

namespace knf {

struct fractional_index {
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
  const auto bits = std::bit_cast<std::uint64_t>(base + 0x1p52);
  return {unsigned(bits), position - base};
#else
  const auto base = unsigned(position);
  return {base, position - base};
#endif
}

} // namespace knf
