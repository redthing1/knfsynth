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
  double lower{}, upper{};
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
    const double span = std::abs(p.slope) + std::abs(p.curvature);
    if (p.value - span >= lower && p.value + span <= upper) {
      return tune(p.value);
    }

    // only average where a pitch ramp crosses a limit. offset its centre
    // so the two triangle-weighted halves reproduce unclipped fm exactly.
    const double centre = p.value + p.curvature / 3;
    const double width = std::abs(p.slope);
    const auto spill = [](double reach, double gap) {
      if (reach <= gap) {
        return 0.;
      }
      const double length = 1 - gap / reach;
      return reach * length * length * length / 6;
    };
    const auto corner = [&](double boundary) {
      const double gap = std::abs(centre - boundary);
      const double bend = centre >= boundary ? p.curvature : -p.curvature;
      return spill(bend + width, gap) + spill(bend - width, gap);
    };
    const double pitch = centre < lower ? lower : centre >= upper ? upper : p.value;
    return tune(pitch + corner(lower) - corner(upper));
  }

  double tune(double octaves) const noexcept {
    const double at =
        std::clamp(base * std::exp2(std::clamp(octaves, -16., 16.)), minimum, frequency_limit);
    range.include({at, at});
    return at;
  }
};

} // namespace knf::dsp
