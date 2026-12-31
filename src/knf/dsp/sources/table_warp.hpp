#pragma once

#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/slice.hpp"

#include <array>

namespace knf::dsp {

struct table_warp {
  static constexpr double per_percent = .0098;
  double amount{}, bends{1}, focus{};

  bool operator==(const table_warp&) const = default;

  struct projection {
    double main, side, gain, side_gain;
  };

  struct coefficients {
    double lower, mix, lower_scale, upper_scale;
  };

  coefficients weights() const noexcept {
    // a fractional frequency would leave a jump at the seam.
    const double lower = std::floor(bends);
    const double mix = signal::smoothstep(bends - lower);

    const double lower_scale = amount * (1 - mix) / lower * (1. / signal::tau);
    const double upper_scale = amount * mix / (lower + 1) * (1. / signal::tau);

    return {lower, mix, lower_scale, upper_scale};
  }

  template <std::size_t n>
#if defined(NDEBUG) && __has_cpp_attribute(gnu::always_inline)
  // keep the projected clocks and their gains in the caller.
  [[gnu::always_inline]]
#endif
  projection project(
      double main, double side, const coefficients* prepared = nullptr
  ) const noexcept {
    projection result{main, side, 1, n == 2 ? 1. : 0.};
    if (!amount) {
      return result;
    }

    if (bends == 1 && !focus) {
      for (unsigned i = 0; i < n; ++i) {
        auto& phase = i ? result.side : result.main;
        auto& gain = i ? result.side_gain : result.gain;
        const auto [sine, cosine] = signal::sine.quadrature(phase);
        phase += amount * sine * (1. / signal::tau);
        gain = 1 + amount * cosine;
      }
      return result;
    }

    const auto [lower, mix, lower_scale, upper_scale] = prepared ? *prepared : weights();

    // keep both clocks together through each pair of sine and cosine reads.
    const std::array phase{main, side};
    std::array<double, n> base;
    for (unsigned i = 0; i < n; ++i) {
      base[i] = signal::fraction(phase[i] - focus);
    }

    auto [offset, slope] = signal::sine.quadrature(base, lower);
    for (auto& value : offset) {
      value *= lower_scale;
    }
    if (mix) {
      const auto [other, gradient] = signal::sine.quadrature(base, lower + 1);
      for (unsigned i = 0; i < n; ++i) {
        offset[i] += upper_scale * other[i];
        slope[i] += mix * (gradient[i] - slope[i]);
      }
    }

    // the derivative compensates for time spent in each part of the wave.
    // even an asymmetric drawing keeps its mean.
    for (unsigned i = 0; i < n; ++i) {
      auto& output = i ? result.side : result.main;
      auto& derivative = i ? result.side_gain : result.gain;
      output = signal::fraction(phase[i] + offset[i]);
      derivative = 1 + amount * slope[i];
    }
    return result;
  }
};

struct warp_limit {
  table_warp shape;
  double harmonics;
};

inline warp_limit limit_warp(const control_values& m, double step) noexcept {
  const double room = .475 / std::max(step, .0001);
  table_warp shape{0, m.warp_bends(), m.warp_focus() * .01};
  if (!m.warp()) {
    return {shape, room};
  }

  // the two neighbours create sidebands at different intervals. make
  // space for the wider one a little before it dominates the blend.
  const double upper = std::ceil(shape.bends);
  const double distance = upper - shape.bends;
  const double spacing = upper - distance * distance;

  const double low = (.16 - step) / .12;
  const double high = (room - 1 - 2.5 * spacing) / (2 * spacing + 2);
  const double headroom = signal::unit(std::min(low, high));
  const double requested = m.warp() * table_warp::per_percent * headroom * headroom;
  const double depth = std::abs(requested);

  // reserve a full pair of sidebands as the bend opens. fade it in only
  // as the original top partial leaves, even for a very shallow bend.
  const double index = (room / spacing) * depth / (1 + depth);
  const double first = std::min(1., 120 * index);
  const double square = first * first;
  const double fourth = square * square;
  shape.amount = requested * fourth * fourth;

  const double spread = 2.5 + .75 * signal::unit(shape.bends - 1);
  const double skirt = spread * std::sqrt(index / (1 + .12 * index));
  return {shape, (room - spacing * (first + skirt)) / (1 + depth)};
}

struct warp_motion {
  ramp amount, bends, focus;

  bool operator==(const warp_motion&) const = default;

  void prepare(const render_slice& slice, table_warp& current, table_warp target) noexcept {
    amount = slice.ramp_to(current.amount, target.amount);
    bends = slice.ramp_to(current.bends, target.bends);
    focus = slice.ramp_to(current.focus, target.focus);
  }

  bool needs_weights() const noexcept {
    return (amount.start || amount.step) &&
           (bends.start != 1 || bends.step || focus.start || focus.step);
  }

  table_warp operator()(unsigned frame) const noexcept {
    return {amount(frame), bends(frame), focus(frame)};
  }
};

} // namespace knf::dsp
