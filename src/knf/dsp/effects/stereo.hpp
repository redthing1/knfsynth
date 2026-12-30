#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/signal.hpp"

#include <array>
#include <span>

namespace knf::dsp {

// a return and a delay tap fold towards mono as they approach either speaker.
struct stereo_position {
  double left{}, right{}, cross{};

  stereo_position() = default;

  stereo_position(double gain, double position, double width = 1) noexcept {
    const auto p = signal::panorama::source(position);
    left = gain * p.left;
    right = gain * p.right;
    cross = .5 * (1 - p.width * width);
  }

  bool operator==(const stereo_position&) const = default;

  bool audible() const noexcept {
    return left || right;
  }

  sample_pair pan(sample_pair x) const noexcept {
    const double side = cross * (x.right - x.left);
    return {left * (x.left + side), right * (x.right - side)};
  }

  void approach(stereo_position target, double amount) noexcept {
    signal::smooth(left, target.left, amount);
    signal::smooth(right, target.right, amount);
    signal::smooth(cross, target.cross, amount);
  }
};

struct stereo_levels {
  double dry{}, wet{};

  stereo_levels() = default;

  explicit stereo_levels(double mix, double level = 1) noexcept {
    const double angle = mix * .0025;
    dry = signal::sine(.25 - angle);
    wet = signal::sine(angle) * level;
  }

  bool operator==(const stereo_levels&) const = default;

  void approach(const stereo_levels& target, double amount) noexcept {
    signal::smooth(dry, target.dry, amount);
    signal::smooth(wet, target.wet, amount);
  }
};

struct stereo_block {
  static constexpr unsigned wet_outlet = 1;
  static constexpr unsigned detector_outlet = 2;
  std::span<float> left, right;
  std::array<std::span<float>, 2> tap{};

  // the isolated return keeps the effect's own output level even at zero mix.
  void mix(
      unsigned i, sample_pair value, const stereo_levels& gain, double level = 1
  ) const noexcept {
    left[i] = float(left[i] * gain.dry + value.left * gain.wet);
    right[i] = float(right[i] * gain.dry + value.right * gain.wet);
    if (!tap[0].empty()) {
      tap[0][i] = float(value.left * level);
      tap[1][i] = float(value.right * level);
    }
  }
};

} // namespace knf::dsp
