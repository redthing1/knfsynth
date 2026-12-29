#pragma once

#include "knf/dsp/effects/resonance.hpp"

namespace knf::dsp {

struct edge_state {
  using sampler = oversampler_4x;

  struct controls {
    double g{}, feedback{}, drive{}, high{}, clip{}, load{};
    bool operator==(const controls&) const = default;
    void approach(const controls&, double amount) noexcept;
  };

  struct losses {
    double limiter{}, bridge{};
  };

  struct channel {
    controls current;
    sampler oversample;
    resonant_filter<2> circuit;
    double previous{}, older{}, bias{};

    double step(const sampler::point&, double g, double recovery, losses&) noexcept;

    void clear_tiny_values() noexcept {
      oversample.clear_tiny_values();
      clear_tiny(previous);
      clear_tiny(older);
      clear_tiny(bias);
    }
  };

  std::array<channel, 2> sides{};
  sampler::side_input modulator;

  void run(
      const control_values&,
      cutoff_motion pitch,
      filter_audio audio,
      filter_peaks& peaks,
      double rate,
      bool gated
  ) noexcept;
};

std::complex<double> edge_response(
    const control_values&, double frequency, double cutoff
) noexcept;

} // namespace knf::dsp
