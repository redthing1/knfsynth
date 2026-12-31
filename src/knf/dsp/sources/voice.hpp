#pragma once

#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/sub.hpp"

#include <array>

namespace knf::dsp {

struct phase_sample {
  double main, side, ring;

  float mix(double value, double spread, const auto& detuned) const noexcept {
    if (spread > 0) {
      value += spread * .5 * (detuned(side) - value);
    }
    return float(value * ring);
  }
};

// use the same blend for ordinary samples and for the change at reset.
template <typename Wave> struct oscillator_voice {
  const Wave& wave;
  double step, side_rate, spread;
  double sub_rate{};
  divided_wave sub{};

  static constexpr double attenuation = .36;

  ramp main_gain() const noexcept {
    const double direct = 1. - spread * .5;
    constexpr double trim = attenuation * .01;
    return {direct * (1. - trim * sub.level.start), -direct * trim * sub.level.step};
  }

  double mix(double main, double low, double side, unsigned i) const noexcept {
    if (sub.active()) {
      if (sub.isolated) {
        return low;
      }
      main += (low * 1.18 - main * attenuation) * sub.level(i) * .01;
    }
    if (spread > 0) {
      main += spread * .5 * (side - main);
    }
    return main;
  }

  // layers moving relative to one another need a sub-frame position
  // as well as the shared phase at each fractional sync read.
  static constexpr bool timed = requires(const Wave& source) { source.relative_motion(); };

  bool relative_motion() const noexcept {
    if constexpr (timed) {
      return wave.relative_motion();
    }
    return false;
  }

  auto read(auto phase, auto rate, unsigned i, double time) const noexcept {
    if constexpr (timed) {
      return wave(phase, rate, i, time);
    } else {
      return wave(phase, rate, i);
    }
  }

  double sample(
      double phase, double side, double bass, double rate, unsigned i, double time = 0
  ) const noexcept {
    const double low = sub.active() ? sub.sample(signal::fraction(bass), sub_rate, i) : 0;
    if (spread > 0) {
      const auto [main, detuned] =
          read(std::array{phase, signal::fraction(side)}, std::array{rate, side_rate}, i, time);
      return mix(main, low, detuned, i);
    }
    return mix(read(phase, rate, i, time), low, 0, i);
  }
};

} // namespace knf::dsp
