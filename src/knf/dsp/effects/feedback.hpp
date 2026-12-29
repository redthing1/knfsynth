#pragma once

#include "knf/dsp/effects/stereo.hpp"

namespace knf::dsp {

template <std::size_t Count> struct outlet_meter {
  std::array<double, Count> peaks{};

  void hear(unsigned i, sample_pair x) noexcept {
    peaks[i] = std::max({peaks[i], std::abs(x.left), std::abs(x.right)});
  }
};

using trail_meter = outlet_meter<std::size(catalog::trail_bands)>;
using tap_meter = outlet_meter<std::size(catalog::echo_taps)>;

struct feedback_path {
  static constexpr unsigned outlet = 2;
  virtual void process(stereo& audio, unsigned offset, unsigned frames) noexcept = 0;
};

// Crossfade the write, so the join is part of the captured sound. A
// release can reverse the fade at any sample. Nothing here is patch data.
struct feedback_hold {
  bool down{};
  double position{};

  double advance(double increment) noexcept {
    if (position == double(down)) {
      return position;
    }
    position = std::clamp(position + (down ? increment : -increment), 0., 1.);
    return signal::smoothstep(position);
  }

  static double step(double rate) noexcept {
    return 1 / (.008 * rate);
  }
};

class feedback_guard {
  double reserve{}, limit{1}, release{}, cut{}, active{};
  sample_pair dc{};

public:
  void tune(double rate) noexcept {
    release = signal::response_step(rate, 120);
    cut = 1 - std::exp(-signal::tau * 25 / rate);
  }

  sample_pair process(sample_pair dry, sample_pair before, sample_pair after) noexcept {
    // Drain subsonic buildup across the whole return. A pitch blend,
    // for example, shifts a note while reinforcing its DC component.
    const bool changed = float(before.left) != after.left || float(before.right) != after.right;
    if (!changed && active == 0) {
      return before;
    }
    signal::smooth(active, changed, changed ? cut : release);
    signal::smooth(dc.left, after.left, cut);
    signal::smooth(dc.right, after.right, cut);
    after.left -= dc.left * active;
    after.right -= dc.right * active;

    // A resonant filter or a hot Drive can add gain on every trip. Keep
    // a small allowance from the fresh input for peaks displaced by phase
    // or stereo processing. The loop itself can only spend what it took in.
    const auto power = [](sample_pair x) { return x.left * x.left + x.right * x.right; };
    reserve *= 1 - .2 * release;
    reserve += power(before) + .125 * power(dry);
    const double demand = power(after);
    signal::smooth(limit, 1, release);
    const double peak = std::max(std::abs(after.left), std::abs(after.right));
    if (peak * limit > 3) {
      limit = 3 / peak;
    }
    if (demand * limit * limit > reserve) {
      limit = std::sqrt(reserve / demand);
    }
    reserve = std::max(0., reserve - demand * limit * limit);
    return {limit * after.left, limit * after.right};
  }
};
} // namespace knf::dsp
