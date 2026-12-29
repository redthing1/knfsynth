#pragma once

#include "knf/dsp/effects/resonance.hpp"
#include "knf/patch/module.hpp"

#include <complex>

namespace knf::dsp {

template <std::size_t count> struct ladder_channel {
  oversampler_4x oversample;
  resonant_filter<count> circuit;
  double drive{}, inverse_drive{};

  void clear_tiny_values() noexcept {
    oversample.clear_tiny_values();
  }
};

inline double ladder_feedback(const control_values& m, double onset) noexcept {
  return onset * std::pow(m.q() / catalog::resonance_onset, 1.35);
}

inline double ladder_drive(const control_values& m) noexcept {
  return .35 * signal::gain(m.push());
}

inline unsigned ladder_tap(const control_values& m) noexcept {
  return m.poles() == 0 ? 1 : m.poles() == 1 ? 2 : 3;
}

inline double ladder_gain(const control_values& m, double feedback) noexcept {
  return signal::gain(m.trim()) * (1 + feedback * m.bass() * .01);
}

// the buffered ladders close the loop at the fourth stage, even for shallower taps.
inline std::complex<double> ladder_transfer(
    double ratio, auto feedback, unsigned tap
) noexcept {
  const auto pole = 1. / std::complex<double>{1., ratio};
  const auto second = pole * pole;
  const auto fourth = second * second;
  const auto output = tap == 1 ? second : tap == 2 ? second * pole : fourth;
  return output / (1. + feedback * fourth);
}

struct ladder_state {
  struct sample {
    double voltage{}, current{};
  };

  struct channel {
    std::array<double, 4> poles{};
    sample previous, older;
  };

  std::array<channel, 2> sides{};
  double previous_drive{1};

  void run(const control_values&, cutoff_motion, filter_audio, double& peak) noexcept;
};

std::complex<double> ladder_response(
    const control_values&, double normalized, double at
) noexcept;

} // namespace knf::dsp
