#pragma once

#include "knf/dsp/signal.hpp"

namespace knf::dsp {

// a ring value measures milliseconds to -60 dB. zero holds indefinitely.
inline double retention(double age_ms, double ring_ms) noexcept {
  constexpr double log_60db = -3 * std::numbers::ln10;
  return ring_ms ? std::exp(log_60db * age_ms / ring_ms) : 1;
}

// centre and radius are in harmonics at the root. as tracking approaches
// zero, move the window through the partials to stay at a fixed frequency.
struct partial_region {
  double fundamental;
  double transpose;
  double scale;
  double centre;
  double radius;
  double strength;
  double stretch;

  partial_region(const control_values& m, double hz) noexcept
      : fundamental(hz * std::exp2((m.pitch() + .01 * m.cents()) / 12)),
        transpose(std::exp2(m.tune() / 12)), strength(signal::gain(m.gain())),
        stretch(m.stretch()) {
    scale = m.tracking() == 100
                ? 1
                : std::pow(signal::hz(m.root()) / fundamental, 1 - m.tracking() * .01);
    centre = m.centre() * scale;
    radius = m.window() ? m.radius() * scale : 0;
  }

  double harmonic(unsigned i, double offset) const noexcept {
    const double n = i + 1;
    if (!(stretch || offset)) {
      return n;
    }
    return n * std::exp2((offset + stretch * std::log2(n)) / 1200);
  }

  static double taper(double x) noexcept {
    if (std::abs(x) >= 1) {
      return 0;
    }
    // a raised cosine meets the dry side with zero slope at both edges.
    return .5 + .5 * signal::sine(.25 + x * .5);
  }

  double weight(double harmonic) const noexcept {
    return radius ? taper((harmonic - centre) / radius) : 1;
  }
};
} // namespace knf::dsp
