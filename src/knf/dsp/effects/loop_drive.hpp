#pragma once

#include "knf/dsp/effects/tuned_delay.hpp"

#include <algorithm>
#include <array>

namespace knf::dsp {

// at low pitches this is a soft clipper, x / sqrt(1 + k x²).
// use a quadrature pair to sense energy at higher pitches. as the
// gain stops following each half cycle it makes fewer folded harmonics.
class loop_drive {
  double strength{};

  static double power(const double* x) noexcept {
    // H(w) = (1 + sin w)² cos⁴(w/2). both components see the same
    // centre sample, so the detector adds no latency to the audio path.
    const double a = 34 * x[0] + 20 * (x[-1] + x[1]) - 4 * (x[-3] + x[3]) - x[-4] - x[4];
    const double b = 20 * (x[-1] - x[1]) + 16 * (x[-2] - x[2]) + 4 * (x[-3] - x[3]);
    return (a * a + b * b) / (64 * 64);
  }

public:
  explicit loop_drive(double db = 0) noexcept {
    if (db > 0) {
      strength = signal::gain(2 * db) - 1;
    }
  }

  bool operator==(const loop_drive&) const = default;

  void follow(loop_drive target, double amount) noexcept {
    signal::smooth(strength, target.strength, amount);
  }

  double loss(delay_history tape, double delay, double mean_square) const noexcept {
    if (!strength) {
      return 0;
    }

    // all neighbours are already in the line. on the shortest delays
    // only the detector hangs back, never the wave itself.
    const double centre = std::max(5., delay);
    const auto at = unsigned(centre);
    std::array<double, 10> history;
    for (unsigned i = 0; i < history.size(); ++i) {
      history[i] = tape.read(at - 4 + i);
    }
    const double left = power(history.data() + 4);
    const double right = power(history.data() + 5);
    const double energy = left + (centre - at) * (right - left);

    // the pair fades towards nyquist. retain a little of the line's
    // slower power estimate to keep those returns from pumping.
    return strength * (energy + .125 * mean_square);
  }
};

} // namespace knf::dsp
