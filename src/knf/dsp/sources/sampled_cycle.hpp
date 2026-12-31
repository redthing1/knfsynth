#pragma once

#include "knf/patch/cycle_kernel.hpp"

#include <array>
#include <cassert>
#include <span>

namespace knf::dsp {

// wrap the interpolator's guard samples once, before the inner loop.
template <unsigned partials> class sampled_cycle {
  // round up to whole groups of eight samples per half-cycle.
  static constexpr unsigned length_for(double upper) noexcept {
    return 16 * (1 + unsigned(.5 * upper));
  }

public:
  static constexpr unsigned max_length = length_for(partials);

private:
  std::array<float, max_length + cycle_kernel::size> samples;
  unsigned length{};

  cycle_windows<1> window(unsigned i) const noexcept {
    return cycle_windows<1>::load(samples.data() + i);
  }

public:
  static constexpr unsigned limit = partials;

  void prepare(unsigned n, const auto& fill) noexcept {
    assert(n >= cycle_kernel::size && n <= max_length);
    length = n;
    auto* start = samples.data() + cycle_kernel::radius - 1;
    fill(std::span(start, n));
    start[n] = start[0];
    for (int i = 1; i < cycle_kernel::radius; ++i) {
      start[-i] = start[n - i];
    }
    for (int i = 1; i <= cycle_kernel::radius; ++i) {
      start[n + i] = start[i];
    }
  }

  // an odd-symmetric cycle needs only its first half.
  void prepare_odd(double upper, const auto& fill) noexcept {
    assert(upper >= 0 && upper <= limit);
    const unsigned n = length_for(upper);
    prepare(n, [&](auto samples) {
      fill(samples.first(n / 2), n);
      samples[0] = samples[n / 2] = 0;
      for (unsigned i = 1; i < n / 2; ++i) {
        samples[n - i] = -samples[i];
      }
    });
  }

  double blend(double phase, const sampled_cycle& delta, double amount) const noexcept {
    assert(length == delta.length);
    const double position = phase * length;
    const auto i = unsigned(position);
    return cycle_kernel(position)(window(i).add(delta.window(i), float(amount)));
  }

  double operator()(double phase) const noexcept {
    const double position = phase * length;
    return cycle_kernel(position)(window(unsigned(position)));
  }
};

} // namespace knf::dsp
