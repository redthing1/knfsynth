#pragma once

#include "knf/patch/wavetable.hpp"

#include <bit>
#include <cstring>

namespace knf {

// a window is exactly the eight samples used by one fractional read.
// keep them together through all the blends so the horizontal sum runs once.
class cycle_window {
#if defined(__clang__) || defined(__GNUC__)
  using group = float __attribute__((vector_size(16)));
#else
  using group = float;
#endif

  static constexpr unsigned lanes = sizeof(group) / sizeof(float);
  static constexpr unsigned half = wavetable::guard / lanes;
  static_assert(wavetable::guard == 4);
  group data[2 * half];

public:
  static cycle_window load(const float* samples) noexcept {
    cycle_window v;
    std::memcpy(v.data, samples, sizeof(v.data));
    return v;
  }

  static cycle_window unpack(const std::int16_t* samples) noexcept {
    cycle_window v;
#if defined(__clang__) || defined(__GNUC__)
    using packed = std::int16_t __attribute__((vector_size(8)));
    for (unsigned i = 0; i < 2; ++i) {
      packed values;
      std::memcpy(&values, samples + 4 * i, sizeof(values));
      v.data[i] = __builtin_convertvector(values, group);
    }
#else
    for (unsigned i = 0; i < 8; ++i) {
      v.data[i] = float(samples[i]);
    }
#endif
    return v;
  }

  cycle_window mix(const cycle_window& to, float amount) const noexcept {
    cycle_window result;
    for (unsigned i = 0; i < 2 * half; ++i) {
      result.data[i] = data[i] + amount * (to.data[i] - data[i]);
    }
    return result;
  }

  cycle_window add(const cycle_window& extra, float amount) const noexcept {
    cycle_window result;
    for (unsigned i = 0; i < 2 * half; ++i) {
      result.data[i] = data[i] + amount * extra.data[i];
    }
    return result;
  }

  double dot(const cycle_window& samples) const noexcept {
    group halves[half];
    for (unsigned i = 0; i < half; ++i) {
      halves[i] = data[i] * samples.data[i] + data[half + i] * samples.data[half + i];
    }
    const auto pair = std::bit_cast<std::array<float, 4>>(halves);
    return double(pair[0] + pair[2]) + (pair[1] + pair[3]);
  }
};

// a fractional delay of t reads between samples 3 and 4. prepare
// the eight lagrange weights once and share them between both frames.
class cycle_kernel {
public:
  static constexpr unsigned steps = 512;
  static constexpr int radius = wavetable::guard;
  static constexpr int size = 2 * radius;
  using taps = std::array<float, size>;
  using bank = std::array<taps, steps + 1>;

private:
  inline static const auto kernels = [] {
    bank result{};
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

  cycle_window weights;

public:
  explicit cycle_kernel(double t, const bank& kernels = cycle_kernel::kernels) noexcept {
    const double x = t * steps;
    const auto k = unsigned(x);
    const auto a = cycle_window::load(kernels[k].data());
    weights = a.mix(cycle_window::load(kernels[k + 1].data()), float(x - k));
  }

  double operator()(const cycle_window& samples) const noexcept {
    return weights.dot(samples);
  }

  // the reverse operation places a sample at a fractional index. the grid
  // wraps so that both sides of the seam receive their share.
  void deposit(std::span<double> grid, unsigned index, double sample) const noexcept {
    const auto values = std::bit_cast<taps>(weights);
    for (unsigned i = 0; i < values.size(); ++i) {
      grid[(grid.size() + index + i - (radius - 1)) % grid.size()] += sample * values[i];
    }
  }
};

} // namespace knf
