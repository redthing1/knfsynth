#pragma once

#include "knf/dsp/sources/slice.hpp"
#include "knf/patch/catalog.hpp"

namespace knf::dsp {

// Track is a fraction of the musical interval. The base rate already
// includes the pitch at the control midpoint, plus any local transposition.
struct playback_rate {
  double base, track;
  std::span<const double> glide;

  playback_rate(double speed, const control_values& m, const render_slice& slice) noexcept
      : base(speed), track(.01 * m.track()),
        glide(track ? slice.glide : std::span<const double>{}) {}

  double operator()(unsigned i) const noexcept {
    if (glide.empty()) {
      return base;
    }
    return base * (track == 1 ? glide[i] : std::pow(glide[i], track));
  }
};

struct playback_cursor {
  double position{}, expected{-1}, remainder{};

  void restart(const render_slice&, double speed) noexcept;
  double begin_scan(const render_slice&, const control_values&, double speed = 1.) noexcept;
  void advance(double distance) noexcept;
};

struct table_step {
  double travel{};
  ramp home{};
  bool closing{};
};

class table_path {
  playback_cursor clock;
  double travel{}, mix{}, target{};

public:
  double returning() const noexcept;

  table_step advance(const render_slice&, const control_values&) noexcept;
};

} // namespace knf::dsp
