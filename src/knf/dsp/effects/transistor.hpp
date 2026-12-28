#pragma once

#include "knf/dsp/effects/resonance.hpp"

namespace knf::dsp {

class transistor_state {
  halfband<6> outer;
  halfband<2> inner;
  resonant_filter<4> circuit;
  double prior{}, centre{};

public:
  void run(
      const control_values&,
      double cutoff,
      std::span<float> audio,
      filter_peaks& peaks,
      double idle_rate = 0
  ) noexcept;
};

std::complex<double> transistor_response(
    const control_values&, double frequency, double cutoff
) noexcept;

} // namespace knf::dsp
