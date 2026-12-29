#pragma once

#include "knf/dsp/effects/ladder.hpp"

namespace knf::dsp {

struct diode_state {
  using sampler = oversampler_4x;

  std::array<ladder_channel<4>, 2> sides{};
  sampler::side_input modulator;
  ladder_motion motion;

  void sleep() noexcept {
    motion.sleep();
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

std::complex<double> diode_response(
    const control_values&, double frequency, double cutoff
) noexcept;

} // namespace knf::dsp
