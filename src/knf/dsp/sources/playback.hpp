#pragma once

#include "knf/dsp/sources/slice.hpp"
#include "knf/patch/catalog.hpp"

namespace knf::dsp {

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
