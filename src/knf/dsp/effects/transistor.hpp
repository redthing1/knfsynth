#pragma once

#include "knf/dsp/effects/ladder.hpp"

namespace knf::dsp {

struct transistor_state : oversampled_filter {
  // four cells, two return capacitors and the output share one release.
  std::array<ladder_channel<7>, 2> sides{};
  ladder_motion motion;
  filter_ramp<ramp_scale::linear> cells, bias;
  std::optional<double> return_level;

  void sleep() noexcept {
    motion.sleep();
    cells.sleep();
    bias.sleep();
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
    const control_values&, double frequency, double cutoff, double rate
) noexcept;

double transistor_voltage(const control_values&, double loss_db) noexcept;
double transistor_current(const control_values&, double voltage) noexcept;

} // namespace knf::dsp
