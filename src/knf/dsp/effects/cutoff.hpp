#pragma once

#include "knf/dsp/signal.hpp"

#include <optional>
#include <span>

namespace knf::dsp {

inline constexpr double frequency_limit = .446;

struct cutoff_range {
  double low{1}, high{};

  void include(cutoff_range other) noexcept {
    low = std::min(low, other.low);
    high = std::max(high, other.high);
  }
};

// a filter reads the driver on the note clock. oversampled models interpolate
// its voltage alongside the input, before the exponential pitch conversion.
class cutoff_motion {
  std::span<const float> input;
  double minimum, amount, slew;
  double& depth;
  cutoff_range& range;

public:
  double base;

  cutoff_motion(
      double normalized,
      double rate,
      double semitones,
      std::optional<double>& previous,
      std::span<const float> driver,
      cutoff_range& measured
  ) noexcept
      : input(driver), minimum(18 / rate), amount(semitones / 12),
        depth(previous ? *previous : previous.emplace(amount)), range(measured),
        base(normalized) {
    if (input.empty()) {
      depth = 0;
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

  double tune(double octaves) const noexcept {
    const double at =
        std::clamp(base * std::exp2(std::clamp(octaves, -16., 16.)), minimum, frequency_limit);
    range.include({at, at});
    return at;
  }
};

} // namespace knf::dsp
