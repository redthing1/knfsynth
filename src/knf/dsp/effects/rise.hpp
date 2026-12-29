#pragma once

#include "knf/dsp/effects/resonance.hpp"

namespace knf::dsp {

// cutoff and limit are fractions of the host rate. lift is in semitones.
double rise_limit(double cutoff, double lift) noexcept;

struct rise_state {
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
  filter_ramp<ramp_scale::linear> loss, lift;
  filter_ramp<ramp_scale::pitch> threshold;

  void sleep() noexcept {
    loss.sleep();
    lift.sleep();
    threshold.sleep();
  }

  void run(
      const control_values&,
      cutoff_motion pitch,
      filter_audio audio,
      cutoff_range& range,
      double rate,
      bool gated
  ) noexcept;
};

std::complex<double> rise_response(
    const control_values&, double frequency, double cutoff, double damping
) noexcept;

} // namespace knf::dsp
