#pragma once

#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/slice.hpp"

namespace knf::dsp {

struct table_warp {
  static constexpr double per_percent = .0098;
  double amount{}, bends{1}, focus{};

  bool operator==(const table_warp&) const = default;

  double apply(double& phase) const noexcept {
    if (!amount) {
      return 1;
    }
    // the derivative compensates for time spent in each part of the wave.
    // even a highly asymmetric drawing keeps its mean.
    if (bends == 1 && !focus) {
      const auto [sine, cosine] = signal::sine.quadrature(phase);
      phase += amount * sine * (1. / signal::tau);
      return 1 + amount * cosine;
    }

    // interpolate two periodic maps. a fractional frequency would leave
    // a jump at the seam. each map's slope stays positive at full depth.
    const double base = signal::fraction(phase - focus);
    const double lower = std::floor(bends);
    const double mix = signal::smoothstep(bends - lower);
    const auto [sine, cosine] = signal::sine.quadrature(lower * base);
    double offset = sine / lower;
    double slope = cosine;
    if (mix) {
      const auto [other, gradient] = signal::sine.quadrature((lower + 1) * base);
      offset += mix * (other / (lower + 1) - offset);
      slope += mix * (gradient - slope);
    }
    phase = signal::fraction(phase + amount * offset * (1. / signal::tau));
    return 1 + amount * slope;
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

  void prepare(const render_slice& slice, table_warp& current, table_warp target) noexcept {
    amount = slice.ramp_to(current.amount, target.amount);
    bends = slice.ramp_to(current.bends, target.bends);
    focus = slice.ramp_to(current.focus, target.focus);
  }

  table_warp operator()(unsigned frame) const noexcept {
    return {amount(frame), bends(frame), focus(frame)};
  }
};

} // namespace knf::dsp
