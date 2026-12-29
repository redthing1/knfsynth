#pragma once

#include "knf/dsp/signal.hpp"

#include <optional>
#include <span>

namespace knf::dsp {

inline constexpr double frequency_limit = .446;

inline double prewarp(double normalized) noexcept {
  return std::tan(signal::pi * std::min(normalized, frequency_limit));
}

struct cutoff_range {
  double low{1}, high{};
  double damping{}; // at the highest corner, even when the two move together

  void include(cutoff_range other) noexcept {
    low = std::min(low, other.low);
    if (other.high > high) {
      high = other.high;
      damping = other.damping;
    }
  }
};

// a filter reads the driver on the note clock. oversampled models interpolate
// its voltage alongside the input, before the exponential pitch conversion.
class cutoff_motion {
  std::span<const float> input;
  double minimum, amount, slew;
  double lower{}, upper{};
  double& depth;
  cutoff_range* range;

public:
  double base;

  cutoff_motion(
      double normalized,
      double rate,
      double semitones,
      std::optional<double>& previous,
      std::span<const float> driver,
      cutoff_range* measured
  ) noexcept
      : input(driver), minimum(18 / rate), amount(semitones / 12),
        depth(previous ? *previous : previous.emplace(amount)), range(measured),
        base(normalized) {
    if (input.empty()) {
      depth = 0;
    } else {
      lower = std::log2(minimum / base);
      upper = std::log2(frequency_limit / base);
    }
    slew = depth == amount ? 0 : 1 - std::exp(-4000 / rate);
  }

  bool connected() const noexcept {
    return !input.empty();
  }

  double next() noexcept {
    const double sample = input.front();
    input = input.subspan(1);
    if (slew) {
      signal::smooth(depth, amount, slew);
    }
    return sample * depth;
  }

  double tune(const signal::sample_curve& p) const noexcept {
    return tune(p.clamped(lower, upper));
  }

  double tune(double octaves) const noexcept {
    const double at =
        std::clamp(base * std::exp2(std::clamp(octaves, -16., 16.)), minimum, frequency_limit);
    if (range) {
      range->include({at, at});
    }
    return at;
  }
};

} // namespace knf::dsp
