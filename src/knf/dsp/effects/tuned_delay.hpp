#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/effects/lagrange.hpp"
#include "knf/dsp/signal.hpp"
#include "knf/patch/catalog.hpp"

#include <bit>
#include <cmath>
#include <complex>
#include <memory>
#include <utility>

namespace knf::dsp {

struct delay_history {
  const float* mono;
  float* own;
  unsigned head, filled, separate, mask;

  void write(double wave) const noexcept {
    own[head] = std::abs(wave) < 1e-30 ? 0.f : float(wave);
  }

  double read(unsigned delay) const noexcept {
    if (delay > filled) {
      return 0.;
    }
    const auto* data = delay > separate ? mono : own;
    return data[(head - delay) & mask];
  }
};

template <unsigned N> struct delay_tap : lagrange_tap<N> {
  using lagrange_tap<N>::first;
  using lagrange_tap<N>::weight;

  using complex = std::complex<double>;

  // polynomial in z^-1 and its first moment, without the integer delay
  std::pair<complex, complex> response(complex z) const noexcept {
    complex value = weight.back(), moment{};
    for (unsigned i = N - 1; i > 0; --i) {
      moment = (moment + value) * z;
      value = value * z + weight[i - 1];
    }
    return {value, moment};
  }

  double read(const delay_history& tape) const noexcept {
    if (first > tape.filled) {
      return 0.;
    }
    const auto i = (tape.head - first - N + 1) & tape.mask;
    double result = 0;
    if (first + N - 1 <= std::min(tape.filled, tape.separate) && i + N - 1 <= tape.mask) {
      const auto* data = tape.own + i;
      for (unsigned j = 0; j < N; ++j) {
        result += weight[j] * data[N - 1 - j];
      }
    } else {
      for (unsigned j = 0; j < N; ++j) {
        result += weight[j] * tape.read(first + j);
      }
    }
    return result;
  }
};

// reserve once. a note starts with no readable samples, and each channel
// can keep reading shared history until its own delay line has filled.
template <module_kind Kind, unsigned Width, unsigned Lines = 1, unsigned Trips = 1>
class tuned_delay {
  static constexpr double minimum_hz = port(Kind, "tune")->minimum;

  static constexpr unsigned capacity(double rate) noexcept {
    return std::bit_ceil(unsigned(rate / (Trips * minimum_hz)) + Width / 2 + 1);
  }

  std::unique_ptr<float[]> data =
      std::make_unique_for_overwrite<float[]>(2 * Lines * capacity(maximum_rate));
  unsigned size{}, head{}, filled{}, separate{};

public:
  static constexpr unsigned width = Width;
  static constexpr unsigned lines = Lines;

  static double period(double hz, double rate) noexcept {
    return rate / (Trips * std::clamp(hz, minimum_hz, std::min(18000., rate / 8)));
  }

  static double period(const control_values& m, double key, double rate) noexcept {
    return period(m.tune() * signal::key_ratio(key, m.key()), rate);
  }

  void reset() noexcept {
    head = filled = separate = 0;
  }

  bool start(double rate) noexcept {
    const auto length = capacity(rate);
    if (length != size) {
      reset();
      size = length;
    }
    return !filled;
  }

  bool shared() const noexcept {
    return !separate;
  }

  delay_history channel(unsigned side, unsigned line = 0) noexcept {
    auto* base = data.get() + 2 * line * size;
    return {base, base + side * size, head, filled, side ? separate : filled, size - 1};
  }

  void advance(bool stereo) noexcept {
    head = (head + 1) & (size - 1);
    filled = std::min(size - 1, filled + 1);
    separate = stereo ? std::min(size - 1, separate + 1) : 0;
  }
};

} // namespace knf::dsp
