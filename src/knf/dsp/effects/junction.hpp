#pragma once

#include "knf/dsp/effects/resonance.hpp"

namespace knf::dsp {

struct junction_state {
  using sampler = oversampler_4x;

  struct channel {
    sampler oversample;
    resonant_filter<2> circuit;

    void clear_tiny_values() noexcept {
      oversample.clear_tiny_values();
    }
  };

  std::array<channel, 2> sides{};
  sampler::side_input modulator;
  filter_ramp<ramp_scale::linear> feedback, morph;
  filter_ramp<ramp_scale::pitch> drive;
  double previous_power{};

  void sleep() noexcept {
    feedback.sleep();
    morph.sleep();
    drive.sleep();
    previous_power = 0;
  }

  void run(
      const control_values&,
      cutoff_motion pitch,
      filter_audio audio,
      filter_peaks& peaks,
      double rate,
      bool gated
  ) noexcept;
};

std::complex<double> junction_response(
    const control_values&, double frequency, double cutoff, double played
) noexcept;

} // namespace knf::dsp
