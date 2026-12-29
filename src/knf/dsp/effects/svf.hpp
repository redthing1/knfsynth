#pragma once

#include "knf/dsp/effects/resonance.hpp"
#include "knf/dsp/effects/state_variable.hpp"

#include <array>
#include <complex>

namespace knf::dsp {

struct svf_state {
  struct channel {
    state_variable_memory primary, other;
  };

  std::array<channel, 2> sides{};
  filter_ramp<ramp_scale::pitch> width, ratio;
  filter_ramp<ramp_scale::linear> balance;

  void run(const control_values&, cutoff_motion, filter_audio, double rate) noexcept;
};

double second_formant(double ratio, double normalized) noexcept;
std::complex<double> svf_response(
    const control_values&, double frequency, double cutoff
) noexcept;

} // namespace knf::dsp
