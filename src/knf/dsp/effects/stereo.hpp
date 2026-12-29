#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/signal.hpp"

#include <array>
#include <span>

namespace knf::dsp {

struct feedback_path {
  virtual void process(stereo& audio, unsigned offset, unsigned frames) noexcept = 0;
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
