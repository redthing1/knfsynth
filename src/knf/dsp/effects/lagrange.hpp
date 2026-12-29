#pragma once

#include <array>

namespace knf::dsp {

template <unsigned N> struct lagrange_tap {
  unsigned first{};
  std::array<double, N> weight{};

  // centred Lagrange interpolation leaves an almost lossless passband.
  // for short delays use fewer neighbours rather than reading future samples.
  template <unsigned K = N> void place(double delay) noexcept {
    if constexpr (K > 2) {
      if (delay < K / 2 - 1) {
        place<K - 2>(delay);
        return;
      }
    }

    constexpr auto scale = [] {
      std::array<double, K> reciprocal{};
      reciprocal[0] = 1;
      for (unsigned i = 1; i < K; ++i) {
        reciprocal[i] = reciprocal[i - 1] / i;
      }
      std::array<double, K> values{};
      for (unsigned i = 0; i < K; ++i) {
        values[i] = reciprocal[i] * reciprocal[K - 1 - i];
      }
      return values;
    }();

    // each basis polynomial is a prefix times a suffix. no divisions,
    // including at integer delays where all but one weight vanish.
    first = unsigned(delay) + 1 - K / 2;
    const double x = delay - first;
    double product = 1;
    for (unsigned i = 0; i < K; ++i) {
      weight[i] = product;
      product *= x - i;
    }
    product = 1;
    for (unsigned i = K; i > 0; --i) {
      weight[i - 1] *= product * scale[i - 1];
      product *= (i - 1) - x;
    }
    for (unsigned i = K; i < N; ++i) {
      weight[i] = 0;
    }
  }
};

} // namespace knf::dsp
