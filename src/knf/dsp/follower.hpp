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
    // both times cover 90% of a step, independent of sample rate.
    const double decay = -1000 * std::numbers::ln10 / rate;
    attack = 1 - std::exp(decay / m.a());
    release = 1 - std::exp(decay / m.r());
    gain = signal::gain(m.sense());
  }

  double step(double magnitude) noexcept {
    signal::smooth(level, magnitude, magnitude > level ? attack : release);
    return signal::unit(level * gain);
  }
};

} // namespace knf::dsp
