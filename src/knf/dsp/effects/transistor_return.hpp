#pragma once

#include "knf/dsp/effects/ladder.hpp"

namespace knf::dsp {

// an ac-coupled return from the last cell. the two real poles give
// H(s) = ds / (1 + ds + s²), unity at cutoff and zero at dc.
// the closed-loop denominator is (1+s)^4 + k - send * H(s).
struct transistor_return {
  static constexpr double ratio = .25;
  static constexpr double level = 3;
  static constexpr double squared = ratio * ratio;
  static constexpr double real = 1 - 6 * squared + squared * squared;
  static constexpr double imag = 4 * ratio * (1 - squared);

  double feedback, damping, onset;

  explicit transistor_return(const control_values& m) noexcept {
    set_feedback(ladder_feedback(m, 4));
  }

  void set_feedback(double loop) noexcept {
    feedback = loop;

    // at the lower pitch, choose the pole spacing to bring the return
    // into phase. its remaining real gain sets the onset of oscillation.
    damping = (feedback + real) / (4 * squared);
    onset = feedback + real + imag * imag / (feedback + real);
  }

  double send(double value) const noexcept {
    return value < 0 ? value * .01 * (5 - feedback) : value / catalog::resonance_onset * onset;
  }

  double blend(double amount) const noexcept {
    const double upper = std::max(0., feedback - 4);
    return signal::unit((amount - upper) / (onset - upper));
  }

  static double anchor(double weight) noexcept {
    // keep the shelf at unity on the lower mode as the return takes over.
    return 1 + weight * (ratio - 1);
  }

  double ring(double value) const noexcept {
    const double amount = send(value);
    if (amount > onset) {
      return ratio;
    }
    return feedback - amount > 4 ? 1 : 0;
  }

  // estimate the frequency pull of the two nonlinearities at the lower
  // mode. only the settled fundamental is compensated. attacks still bend.
  double pull(double cells) const noexcept {
    constexpr double slope = -12 * ratio + 4 * ratio * squared;
    constexpr double rise = 4 - 12 * squared;
    constexpr double power = (1 + squared) * (1 + squared) * (1 + squared) * (1 + squared);
    const double phase = imag / (real + feedback);
    const double change = -(1 + 1 / squared) / damping;

    const double cell = (power - 1) * cells * cells / (16 * squared);
    const double pair = power * (5. / 18);
    const double a = cell * ratio * slope + pair * real;
    const double b = cell * ratio * rise + pair * imag;
    const double shift = (b - phase * a) / (rise - phase * slope - change * (feedback + real));
    const double tilt = a + phase * b - shift * (slope + phase * rise + change * imag);
    return shift / (ratio * (level * level / (1 + phase * phase) + 2 * tilt / onset));
  }

  double tuning(double cutoff, double value) const noexcept {
    return prewarp(cutoff, blend(send(value)));
  }

  static double prewarp(double cutoff, double weight) noexcept {
    const double angle = signal::pi * .25 * cutoff;
    const double g = std::tan(angle);
    // tan(angle / 4) * 4 to better than a cent over the entire range.
    const double sub = angle * (1 + angle * angle * squared / 3);
    return g + weight * (sub - g);
  }
};

} // namespace knf::dsp
