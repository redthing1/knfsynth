#pragma once

#include "knf/dsp/ramp.hpp"
#include "knf/dsp/signal.hpp"

namespace knf::dsp {

// A fresh note starts at the requested position. A held note moves
// between control readings, including on sends and isolated outputs.
struct mix_state {
  struct gains {
    ramp level, left, right, width;
  };

  double level{};
  signal::panorama pan{};
  bool started{};

  gains move(
      double gain, signal::panorama target, unsigned frames, unsigned remaining
  ) noexcept {
    if (!started) {
      *this = {gain, target, true};
    }
    const auto follow = [&](double& current, double destination) {
      return ramp::to(current, destination, frames, remaining);
    };
    return {
        follow(level, gain),
        follow(pan.left, target.left),
        follow(pan.right, target.right),
        follow(pan.width, target.width)
    };
  }
};

} // namespace knf::dsp
