#pragma once

#include "knf/dsp/signal.hpp"

namespace knf::dsp {

class follower {
  double attack{}, release{}, gain{}, buildup{}, level{}, body{};

public:
  bool silent() const noexcept {
    return level == 0 && body == 0;
  }

  void tune(const control_values& m, double rate) noexcept {
    attack = signal::response_step(rate, m.type() ? .4 : m.a());
    buildup = m.type() ? signal::response_step(rate, m.window()) : 0;
    release = signal::response_step(rate, m.r());
    gain = signal::gain(m.sense());
  }

  double step(double magnitude) noexcept {
    signal::smooth(level, magnitude, magnitude > level ? attack : release);
    if (!buildup) {
      body = level;
      return signal::unit(level * gain);
    }
    // Compare before clipping so that a hard hit on a loud part still registers.
    signal::smooth(body, magnitude, magnitude > body ? buildup : release);
    return signal::unit((level - body) * gain);
  }
};

} // namespace knf::dsp
