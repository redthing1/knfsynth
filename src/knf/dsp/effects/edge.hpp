#pragma once

#include "knf/dsp/effects/resonance.hpp"

namespace knf::dsp {

struct edge_state : oversampled_filter {
  struct controls {
    double feedback{}, drive{}, high{}, clip{}, load{}, bias{};
    bool operator==(const controls&) const = default;
    void approach(const controls&, double amount) noexcept;
  };

  struct losses {
    double limiter{}, bridge{};
  };

  struct channel {
    controls current;
    sampler oversample;
    resonant_filter<3> circuit;
    double previous{}, older{}, charge{};

    double step(const sampler::point&, double g, double recovery, losses&) noexcept;

    void clear_tiny_values() noexcept {
      oversample.clear_tiny_values();
      clear_tiny(previous);
      clear_tiny(older);
      clear_tiny(charge);
    }
  };

  std::array<channel, 2> sides{};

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
    const control_values&, double frequency, double cutoff, double rate
) noexcept;

} // namespace knf::dsp
