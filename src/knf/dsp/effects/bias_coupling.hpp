#pragma once

#include "knf/dsp/effects/halfband.hpp"

namespace knf::dsp {

// rectification can leave a mean on the wet tap. charge the output
// capacitor over 20 ms and let it discharge through a live zero crossing.
struct bias_coupling {
  double amount, step;

  static double recovery_at(double rate) noexcept {
    return 1 - std::exp(-1000 / (oversampler_4x::factor * rate));
  }

  // taper the coupling over the first five percent on either side of zero.
  bias_coupling(double bias, double range, double recovery) noexcept
      : amount(signal::smoothstep(signal::unit(std::abs(bias) * (20 / range)))),
        step(.05 * recovery) {}

  double apply(double sample, double& offset) const noexcept {
    offset += step * (amount * sample - offset);
    return sample - offset;
  }

  std::complex<double> response(double frequency) const noexcept {
    if (!amount) {
      return 1.;
    }
    const auto z = std::polar(1., -signal::tau * frequency);
    return 1. - amount * step / (1. - (1. - step) * z);
  }
};

} // namespace knf::dsp
