#pragma once

#include "knf/dsp/signal.hpp"

namespace knf::dsp {

class follower {
  double attack{}, release{}, gain{}, buildup{}, level{}, body{};

  void follow(double magnitude) noexcept {
    signal::smooth(level, magnitude, magnitude > level ? attack : release);
  }

public:
  bool silent() const noexcept {
    return level == 0 && body == 0;
  }

  void transient(double window, double tail, double rate) noexcept {
    attack = signal::response_step(rate, .4);
    buildup = signal::response_step(rate, window);
    release = signal::response_step(rate, tail);
  }

  void tune(const control_values& m, double rate) noexcept {
    if (m.type()) {
      transient(m.window(), m.r(), rate);
    } else {
      attack = signal::response_step(rate, m.a());
      buildup = 0;
      release = signal::response_step(rate, m.r());
    }
    gain = signal::gain(m.sense());
  }

  double step(double magnitude) noexcept {
    follow(magnitude);
    if (!buildup) {
      body = level;
      return signal::unit(level * gain);
    }
    // Compare before clipping so that a hard hit on a loud part still registers.
    signal::smooth(body, magnitude, magnitude > body ? buildup : release);
    return signal::unit((level - body) * gain);
  }

  double fraction(double magnitude) noexcept {
    // Split the rising envelope. Comparing two rectifiers directly would
    // send part of a sustained noise floor to Attack on every sample.
    follow(magnitude);
    body = std::min(body, level);
    signal::smooth(body, level, buildup);
    return (level - body) / std::max(level, 1e-8);
  }
};

} // namespace knf::dsp
