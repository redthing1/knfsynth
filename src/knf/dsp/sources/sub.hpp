#pragma once

#include "knf/dsp/sources/edges.hpp"
#include "knf/dsp/sources/slice.hpp"

#include <cmath>
#include <numbers>

namespace knf::dsp {

// the positive edge pair straddles a sine's crest. keep the first harmonic
// in phase and at unit gain so a wave sweep adds colour without losing bass.
struct divided_wave {
  ramp level{}, shape{};
  bool isolated{};

  bool active() const noexcept {
    return isolated || level.start || level.step;
  }

  double sample(double phase, double step, unsigned i) const noexcept {
    const double wave = shape(i);
    if (!wave) {
      return signal::sine.wrapped(phase);
    }

    const double square = pulse(phase, step, .5) * (signal::pi * .5);
    if (wave < 1.) {
      return std::lerp(signal::sine.wrapped(phase), square, wave);
    }
    if (wave == 1.) {
      return square;
    }
    const double narrow = pulse(phase, step, .25) * (signal::pi / std::numbers::sqrt2);
    return std::lerp(square, narrow, wave - 1.);
  }

private:
  static double pulse(double phase, double step, double width) noexcept {
    const double start = signal::fraction(phase - .25 + .5 * width);
    const double end = signal::fraction(start - width);
    const double value = double(start < width) - width;
    return value + edges.periodic<false>(start, step, 1.) -
           edges.periodic<false>(end, step, 1.);
  }
};

} // namespace knf::dsp
