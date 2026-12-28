#pragma once

#include "knf/dsp/effects/resonance.hpp"

namespace knf::dsp {

struct transistor_state {
  using sampler = oversampler_4x;

  struct channel {
    sampler oversample;
    resonant_filter<4> circuit;

    void clear_tiny_values() noexcept {
      oversample.clear_tiny_values();
    }
  };

  std::array<channel, 2> sides{};
  sampler::side_input modulator;

  void run(
      const control_values&,
      cutoff_motion pitch,
      filter_audio audio,
      filter_peaks& peaks,
      double idle_rate = 0
  ) noexcept;
};

std::complex<double> transistor_response(
    const control_values&, double frequency, double cutoff
) noexcept;

} // namespace knf::dsp
