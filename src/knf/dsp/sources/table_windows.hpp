#pragma once

#include "knf/patch/table/reconstruction.hpp"

#include <array>
#include <cstddef>

namespace knf::dsp {

// give each clock one position. periods of the same length can share the
// window addresses and the fractional delay, even on different scan rows.
template <std::size_t n> struct table_windows {
  std::array<unsigned, n> offset;
  std::array<cycle_kernel::location, n> location;

  table_windows(
      const wavetable::band& level, const std::array<double, n>& phase, unsigned start = 1
  ) noexcept
      : location(cycle_kernel::locate(phase, level.length)) {
    for (unsigned i = 0; i < n; ++i) {
      const auto index = location[i].sample();
      const auto wrapped = index < level.length ? index : 0;
      offset[i] = start + wrapped;
    }
  }

#if defined(NDEBUG) && __has_cpp_attribute(gnu::always_inline)
  [[gnu::always_inline]]
#endif
  std::array<double, n> read(const cycle_windows<n>& samples) const noexcept {
    std::array<double, n> result;
    unsigned i = 0;
    for (; i + 1 < n; i += 2) {
      const cycle_kernel a(location[i], table::reconstruction);
      const cycle_kernel b(location[i + 1], table::reconstruction);
      const auto [first, second] = a.pair(samples, i, b);
      result[i] = first;
      result[i + 1] = second;
    }
    if (i < n) {
      const cycle_kernel kernel(location[i], table::reconstruction);
      result[i] = kernel(samples, i);
    }
    return result;
  }

#if defined(NDEBUG) && __has_cpp_attribute(gnu::always_inline)
  [[gnu::always_inline]]
#endif
  std::array<std::array<double, n>, 2> read(
      const cycle_windows<n>& left, const cycle_windows<n>& right
  ) const noexcept {
    std::array<double, n> a, b;
    for (unsigned i = 0; i < n; ++i) {
      const cycle_kernel kernel(location[i], table::reconstruction);
      const auto pair = kernel(left, right, i);
      a[i] = pair[0];
      b[i] = pair[1];
    }
    return {a, b};
  }
};

} // namespace knf::dsp
