#pragma once

#include "knf/patch/wavetable.hpp"

namespace knf {

// a fractional delay of t reads between samples 3 and 4. prepare
// the eight lagrange weights once and share them between both frames.
class cycle_kernel {
  static constexpr unsigned steps = 512;
  static constexpr int radius = wavetable::guard;
  static constexpr int size = 2 * radius;
  using taps = std::array<float, size>;
  inline static const auto kernels = [] {
    std::array<taps, steps + 1> result{};
    for (unsigned row = 0; row <= steps; ++row) {
      const double x = radius - 1 + double(row) / steps;
      for (int i = 0; i < size; ++i) {
        double weight = 1;
        for (int j = 0; j < size; ++j) {
          if (i != j) {
            weight *= (x - j) / (i - j);
          }
        }
        result[row][i] = float(weight);
      }
    }
    return result;
  }();

  taps weights;

public:
  explicit cycle_kernel(double t) noexcept {
    const double x = t * steps;
    const auto k = unsigned(x);
    const float mix = float(x - k);
    for (unsigned i = 0; i < weights.size(); ++i) {
      const float a = kernels[k][i];
      weights[i] = a + (kernels[k + 1][i] - a) * mix;
    }
  }

  double operator()(const float* samples) const noexcept {
    // independent pairs vectorize without changing summation order.
    static_assert(radius == 4);
    std::array<float, radius> pair;
    for (unsigned i = 0; i < pair.size(); ++i) {
      pair[i] = weights[i] * samples[i] + weights[i + radius] * samples[i + radius];
    }
    return double(pair[0] + pair[2]) + (pair[1] + pair[3]);
  }

  // the reverse operation places a sample at a fractional index. the grid
  // wraps so that both sides of the seam receive their share.
  template <std::size_t N>
  void deposit(std::array<double, N>& grid, unsigned index, double sample) const noexcept {
    for (unsigned i = 0; i < weights.size(); ++i) {
      grid[(N + index + i - (radius - 1)) % N] += sample * weights[i];
    }
  }
};

} // namespace knf
