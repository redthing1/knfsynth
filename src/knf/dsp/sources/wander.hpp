#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/sources/slice.hpp"
#include "knf/patch/catalog.hpp"

namespace knf::dsp {

double wander_at(unsigned slot, double position) noexcept;

struct drift_motion {
  double step{}, octaves{}, offset{}, cursor{};
};

struct oscillator_rest {
  double frames{}, start{};
  unsigned members{};
  drift_motion motion;

  double equivalent_frames(unsigned slot, double pitch, double rate) const noexcept;
};

class wander_clock {
  double position{}, start{};
  drift_motion last;
  unsigned first{quantum};

public:
  void reset(bool resume, unsigned seed) noexcept;
  double advance(const render_slice&, const control_values&, oscillator_rest&) noexcept;

  double cursor() const noexcept {
    return position;
  }
};

} // namespace knf::dsp
