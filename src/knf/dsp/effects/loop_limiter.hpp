#pragma once

#include "knf/dsp/signal.hpp"

#include <array>
#include <cmath>

namespace knf::dsp {

// an impulsive pluck should stay proportional to force. a sustained driver
// can otherwise build up for thousands of periods at exactly the note pitch.
struct loop_limiter {
  double step, notch, memory;

  explicit loop_limiter(double period) noexcept {
    step = 3.5 / (period + 1.75);
    const double ratio = step / (2 * signal::sine(1 / period));
    notch = ratio * ratio;
    memory = notch / (1 - step);
  }

  double apply(double wave, std::array<double, 4>& state) const noexcept {
    auto& [a, b, c, d] = state;
    a += step * (wave * wave - a);
    b += step * (a - b);

    // a sinusoid's power ripples at twice its frequency. cancel that
    // component in the envelope so the limiter won't modulate the tone.
    const double power = d + notch * (b - c) + memory * (d - c);
    c += step * (b - c);
    d += step * (c - d);

    // the smooth gain approaches unity at low energy, and 1/peak for a loud tone.
    const double limited = wave / std::sqrt(std::sqrt(1 + 4 * power * power));
    const double excess = std::abs(limited) - 1.35;
    if (excess <= 0) {
      return limited;
    }
    return std::copysign(1.35 + excess / std::sqrt(1 + 4 * excess * excess), limited);
  }
};

} // namespace knf::dsp
