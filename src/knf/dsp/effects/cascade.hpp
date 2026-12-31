#pragma once

#include "knf/dsp/effects/ladder.hpp"

namespace knf::dsp {

struct cascade_state : cell_ladder_state {
  void run(
      const control_values&,
      cutoff_motion pitch,
      filter_audio audio,
      filter_peaks& peaks,
      double rate,
      bool gated
  ) noexcept;
};

std::complex<double> cascade_response(
    const control_values&, double frequency, double cutoff
) noexcept;

} // namespace knf::dsp
