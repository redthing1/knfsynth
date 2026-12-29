#pragma once

#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/slice.hpp"

namespace knf::dsp {

// move one point of a cycle. the clock and its first six derivatives
// meet the ordinary clock at both edges of the window.
struct table_pull {
  double origin{}, radius{}, shift{};

  static constexpr double travel = .4;

  static table_pull from(const control_values& m, double room) noexcept {
    const double radius = .005 * m.pull_span();
    const double reach = radius * (room - 1);
    const double headroom = signal::unit((reach - 2.4) / 3.6);
    const double shift = .01 * m.pull() * travel * radius * headroom * headroom;
    return {.01 * m.pull_point(), radius, shift};
  }

  double harmonics(double room) const noexcept {
    // budget the moving band at full travel. keep the high partials
    // running on their original clock as the point moves.
    const double index = room * radius * .5;
    const double skirt = 2 + 3 * std::sqrt(index / (1 + .06 * index));
    return std::max(1., .5 * (room - skirt / radius));
  }

  struct reading {
    double phase, speed;
  };

  reading read(double phase) const noexcept {
    const double distance = signal::fraction(phase - origin - shift + .5) - .5;
    if (std::abs(distance) >= radius) {
      return {phase, 1};
    }

    const double x = distance / radius;
    const double base = 1 - x * x;
    const double cube = base * base * base;
    const double sixth = cube * cube;
    const double weight = sixth * base;

    // the steepest slope is at |x| = 1/sqrt(13). limiting travel to
    // .4 radii keeps playback forward and preserves the cycle mean.
    const double speed = 1 + (14 * shift / radius) * x * sixth;
    return {signal::fraction(phase - shift * weight), speed};
  }
};

struct pull_motion {
  ramp origin, radius, shift;

  bool active() const noexcept {
    return shift.start || shift.step;
  }

  void prepare(const render_slice& slice, table_pull& current, table_pull target) noexcept {
    if (!current.shift) {
      current.origin = target.origin;
      current.radius = target.radius;
    }
    // crossing the seam should move to the adjacent point.
    current.origin += std::round(target.origin - current.origin);
    origin = slice.ramp_to(current.origin, target.origin);
    radius = slice.ramp_to(current.radius, target.radius);
    shift = slice.ramp_to(current.shift, target.shift);
  }

  table_pull operator()(unsigned frame) const noexcept {
    return {origin(frame), radius(frame), shift(frame)};
  }
};

} // namespace knf::dsp
