#pragma once

#include "knf/dsp/effects/ladder.hpp"

namespace knf::dsp {

struct transistor_state {
  using sampler = oversampler_4x;

  // four ladder cells and two coupling capacitors share one release.
  std::array<ladder_channel<6>, 2> sides{};
  sampler::side_input modulator;
  ladder_glide tuning;
  std::optional<double> return_level;

  void sleep() noexcept {
    tuning.sleep();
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
