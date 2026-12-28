#pragma once

#include "knf/dsp/effects/resonance.hpp"

namespace knf::dsp {

class sweep_state {
  halfband<4> oversample;
  halfband_leg<4> modulator;
  resonant_filter<2> circuit;
  double power{};

public:
  void run(
      const control_values&,
      cutoff_motion pitch,
      std::span<float> audio,
      double& peak,
      double idle_rate = 0
  ) noexcept;
};

std::complex<double> sweep_response(
    const control_values&, double frequency, double cutoff
) noexcept;

} // namespace knf::dsp
