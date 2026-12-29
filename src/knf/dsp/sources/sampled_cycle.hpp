#pragma once

#include "knf/patch/cycle_kernel.hpp"

#include <array>
#include <cassert>
#include <span>

namespace knf::dsp {

// an odd-symmetric cycle needs only its first half. mirror it and
// wrap the interpolator's guard samples once, before the inner loop.
template <unsigned partials> class sampled_cycle {
  // round up to whole groups of eight samples per half-cycle.
  static constexpr unsigned length_for(double upper) noexcept {
    return 16 * (1 + unsigned(.5 * upper));
  }

  static constexpr unsigned capacity = length_for(partials);
  std::array<float, capacity + cycle_kernel::size> samples;
  unsigned length{};

public:
  static constexpr unsigned limit = partials;

  void prepare(double upper, const auto& fill) noexcept {
    assert(upper >= 0 && upper <= limit);
    const unsigned n = length_for(upper);
    length = n;
    auto* start = samples.data() + cycle_kernel::radius - 1;
    fill(std::span(start, n / 2), n);
    start[0] = start[n] = start[n / 2] = 0;
    for (unsigned i = 1; i < n / 2; ++i) {
      start[n - i] = -start[i];
    }
    for (int i = 1; i < cycle_kernel::radius; ++i) {
      start[-i] = start[n - i];
    }
    for (int i = 1; i <= cycle_kernel::radius; ++i) {
      start[n + i] = start[i];
    }
  }

  double operator()(double phase) const noexcept {
    const double position = phase * length;
    const auto window = cycle_windows<1>::load(samples.data() + unsigned(position));
    return cycle_kernel(position)(window);
  }
};

} // namespace knf::dsp
