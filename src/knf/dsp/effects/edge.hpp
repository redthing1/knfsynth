#pragma once

#include "knf/dsp/effects/resonance.hpp"

namespace knf::dsp {

class edge_state {
  struct controls {
    double g{}, feedback{}, drive{}, high{}, clip{};

    bool operator==(const controls&) const = default;
    void approach(const controls&, double amount) noexcept;
  };

  controls current;
  oversampler_4x oversample;
  nyquist_guard output;
  resonant_filter<2> circuit;
  double previous{}, older{};

  double process(double input, filter_peaks& peaks) noexcept;

public:
  void run(
      const control_values&,
      double cutoff,
      std::span<float> audio,
      filter_peaks& peaks,
      double rate,
      bool gated
  ) noexcept;
};

std::complex<double> edge_response(
    const control_values&, double frequency, double cutoff
) noexcept;

} // namespace knf::dsp
