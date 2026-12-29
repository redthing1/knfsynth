#pragma once

#include "knf/dsp/signal.hpp"

namespace knf::dsp {

class follower {
  double attack{}, release{}, gain{}, level{};

public:
  bool silent() const noexcept {
    return level == 0;
  }

  void tune(const control_values& m, double rate) noexcept {
    attack = signal::response_step(rate, m.a());
    release = signal::response_step(rate, m.r());
    gain = signal::gain(m.sense());
  }

  double step(double magnitude) noexcept {
    signal::smooth(level, magnitude, magnitude > level ? attack : release);
    return signal::unit(level * gain);
  }
};

} // namespace knf::dsp
