#pragma once

#include "knf/dsp/effects/resonance.hpp"

namespace knf::dsp {

struct sweep_state {
  using sampler = oversampler_4x;

  struct channel {
    sampler oversample;
    resonant_filter<2> circuit;
    double power{};

    void clear_tiny_values() noexcept {
      oversample.clear_tiny_values();
      clear_tiny(power);
    }
  };

  std::array<channel, 2> sides{};
  sampler::side_input modulator;
  filter_ramp<ramp_scale::linear> resonance, morph, centre;
  filter_ramp<ramp_scale::pitch> drive;

  void sleep() noexcept {
    resonance.sleep();
    morph.sleep();
    centre.sleep();
    drive.sleep();
  }

  void run(
      const control_values&,
      cutoff_motion pitch,
      filter_audio audio,
      double& peak,
      double rate,
      bool gated
  ) noexcept;
};

std::complex<double> sweep_response(
    const control_values&, double frequency, double cutoff
) noexcept;

} // namespace knf::dsp
