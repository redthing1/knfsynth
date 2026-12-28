#pragma once

#include "knf/dsp/effects/resonance.hpp"

namespace knf::dsp {

struct transistor_state {
  using sampler = oversampler_4x;

  struct channel {
    sampler oversample;
    // four ladder cells and two coupling capacitors share one release.
    resonant_filter<6> circuit;

    void clear_tiny_values() noexcept {
      oversample.clear_tiny_values();
    }
  };

  std::array<channel, 2> sides{};
  sampler::side_input modulator;
  std::optional<double> return_level;

  void sleep() noexcept {
    return_level.reset();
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

std::complex<double> transistor_response(
    const control_values&, double frequency, double cutoff
) noexcept;

} // namespace knf::dsp
