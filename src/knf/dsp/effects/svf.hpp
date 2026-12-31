#pragma once

#include "knf/dsp/effects/phase_match.hpp"
#include "knf/dsp/effects/resonance.hpp"
#include "knf/dsp/effects/state_variable.hpp"

#include <array>
#include <complex>

namespace knf::dsp {

struct svf_state {
  using sampler = oversampler_4x;

  struct memory {
    state_variable_memory primary, other;

    void clear_tiny() noexcept {
      primary.clear_tiny();
      other.clear_tiny();
    }
  };

  struct channel {
    memory direct, driven;
    sampler oversample;
  };

  std::array<channel, 2> sides{};
  converter_fade conversion;
  sampler::side_input modulator;
  filter_ramp<ramp_scale::pitch> width, ratio;
  filter_ramp<ramp_scale::linear> balance;

  void run(const control_values&, cutoff_motion, filter_audio, double rate) noexcept;
};

double second_formant(double ratio, double normalized) noexcept;
std::complex<double> svf_response(
    const control_values&, double frequency, double cutoff, bool converted
) noexcept;

} // namespace knf::dsp
