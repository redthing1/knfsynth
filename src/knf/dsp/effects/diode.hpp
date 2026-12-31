#pragma once

#include "knf/dsp/effects/ladder.hpp"

namespace knf::dsp {

struct diode_state : oversampled_filter {
  std::array<ladder_channel<4>, 2> sides{};
  ladder_motion motion;
  filter_ramp<ramp_scale::linear> cells;

  void sleep() noexcept {
    motion.sleep();
    cells.sleep();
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
