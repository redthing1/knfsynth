#pragma once

#include "knf/math/fractional_index.hpp"
#include "knf/patch/wavetable.hpp"

#include <array>
#include <bit>
#include <cstddef>
#include <cstring>

namespace knf {

// a window is exactly the eight samples used by one fractional read.
// keep them together through all the blends so the horizontal sum runs once.
template <std::size_t n> class cycle_windows {
  template <std::size_t> friend class cycle_windows;

#if defined(__clang__) || defined(__GNUC__)
  using group = float __attribute__((vector_size(16)));
#else
  using group = float;
#endif

  static constexpr unsigned lanes = sizeof(group) / sizeof(float);
  static constexpr unsigned half = wavetable::guard / lanes;
  static constexpr unsigned stride = 2 * half;
  static_assert(wavetable::guard == 4);

  using offsets = std::array<unsigned, n>;
  group data[stride * n];

  auto fold(const cycle_windows<1>& kernel, unsigned k) const noexcept {
    const auto* samples = data + k * stride;
    std::array<group, half> result;
    for (unsigned i = 0; i < half; ++i) {
      result[i] = kernel.data[i] * samples[i] + kernel.data[half + i] * samples[half + i];
    }
    return result;
  }

public:
#if defined(NDEBUG) && !defined(__clang__) && __has_cpp_attribute(gnu::always_inline)
  // keep the two windows in registers across the blend.
  [[gnu::always_inline]]
#endif
  static cycle_windows load(const float* samples, const offsets& at = {}) noexcept {
    cycle_windows v;
    for (unsigned k = 0; k < n; ++k) {
      // load one unaligned vector at a time to avoid spilling whole windows.
      for (unsigned i = 0; i < stride; ++i) {
        std::memcpy(v.data + k * stride + i, samples + at[k] + lanes * i, sizeof(group));
      }
    }
    return v;
  }

  void store(float* samples) const noexcept {
    std::memcpy(samples, data, sizeof(data));
  }

  std::array<cycle_windows<1>, n> split() const noexcept {
    return std::bit_cast<std::array<cycle_windows<1>, n>>(data);
  }

  static cycle_windows unpack(const std::int16_t* samples, const offsets& at) noexcept {
    cycle_windows v;
    for (unsigned k = 0; k < n; ++k) {
#if defined(__clang__) || defined(__GNUC__)
      using packed = std::int16_t __attribute__((vector_size(8)));
      for (unsigned i = 0; i < 2; ++i) {
        packed values;
        std::memcpy(&values, samples + at[k] + 4 * i, sizeof(values));
        v.data[k * stride + i] = __builtin_convertvector(values, group);
      }
#else
      for (unsigned i = 0; i < 8; ++i) {
        v.data[k * stride + i] = float(samples[at[k] + i]);
      }
#endif
    }
    return v;
  }

  cycle_windows mix(const cycle_windows& to, float amount) const noexcept {
    cycle_windows result;
    for (unsigned i = 0; i < n * stride; ++i) {
      result.data[i] = data[i] + amount * (to.data[i] - data[i]);
    }
    return result;
  }

  cycle_windows add(const cycle_windows& extra, float amount) const noexcept {
    cycle_windows result;
    for (unsigned i = 0; i < n * stride; ++i) {
      result.data[i] = data[i] + amount * extra.data[i];
    }
    return result;
  }

  double dot(const cycle_windows<1>& kernel, unsigned k) const noexcept {
    const auto halves = fold(kernel, k);
#if defined(__clang__) || defined(__GNUC__)
    using pair = float __attribute__((vector_size(8)));
    const auto [lo, hi] = std::bit_cast<std::array<pair, 2>>(halves);
    const auto sum = lo + hi;
    return double(sum[0]) + sum[1];
#else
    const auto pair = std::bit_cast<std::array<float, 4>>(halves);
    return double(pair[0] + pair[2]) + (pair[1] + pair[3]);
#endif
  }

  std::array<double, 2> dot_pair(
      const cycle_windows<1>& first,
      unsigned i,
      const cycle_windows& other,
      const cycle_windows<1>& second,
      unsigned j
  ) const noexcept {
#if defined(__clang__) || defined(__GNUC__)
    // interleave the two rows so one vector adds both sets of even and odd taps.
    // keep the final addition in double, in the same order as a single window.
    const auto a = fold(first, i)[0];
    const auto b = other.fold(second, j)[0];
    const group low{a[0], b[0], a[1], b[1]};
    const group high{a[2], b[2], a[3], b[3]};
    const auto sum = low + high;

    using pair = float __attribute__((vector_size(8)));
    using wide = double __attribute__((vector_size(16)));
    const auto [lo, hi] = std::bit_cast<std::array<pair, 2>>(sum);
    const auto values = __builtin_convertvector(lo, wide) + __builtin_convertvector(hi, wide);
    return std::bit_cast<std::array<double, 2>>(values);
#else
    return {dot(first, i), other.dot(second, j)};
#endif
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

  cycle_windows<1> weights;

public:
  // use the same subgrid for the window offset and fractional delay.
  struct location {
    unsigned substep;
    float blend;

    unsigned sample() const noexcept {
      return substep / steps;
    }
  };

  template <std::size_t n>
  static std::array<location, n> locate(
      const std::array<double, n>& phase, unsigned length
  ) noexcept {
    const auto points = split_indices(phase, length * steps);
    std::array<location, n> result;
    for (unsigned i = 0; i < n; ++i) {
      result[i] = {points[i].index, float(points[i].fraction)};
    }
    return result;
  }

  static location locate(double position, unsigned length = 1) noexcept {
    return locate(std::array{position}, length).front();
  }

  explicit cycle_kernel(double position, const bank& kernels = cycle_kernel::kernels) noexcept
      : cycle_kernel(locate(position), kernels) {}

#if defined(NDEBUG) && !defined(__clang__) && __has_cpp_attribute(gnu::always_inline)
  [[gnu::always_inline]]
#endif
  cycle_kernel(location point, const bank& kernels) noexcept {
    const auto k = point.substep % steps;
    const auto a = cycle_windows<1>::load(kernels[k].data());
    weights = a.mix(cycle_windows<1>::load(kernels[k + 1].data()), point.blend);
  }

  template <std::size_t n>
  double operator()(const cycle_windows<n>& samples, unsigned k = 0) const noexcept {
    return samples.dot(weights, k);
  }

  template <std::size_t n>
  std::array<double, 2> operator()(
      const cycle_windows<n>& first, const cycle_windows<n>& second, unsigned k
  ) const noexcept {
    return first.dot_pair(weights, k, second, weights, k);
  }

  template <std::size_t n>
  std::array<double, 2> pair(
      const cycle_windows<n>& samples, unsigned k, const cycle_kernel& next
  ) const noexcept {
    return samples.dot_pair(weights, k, samples, next.weights, k + 1);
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
