#pragma once

#include "knf/dsp/signal.hpp"

namespace knf::dsp {

// Smooth a change of slope across a six dB knee.
inline double soft_knee(double above) noexcept {
  if (above <= -3) {
    return 0;
  }
  return above >= 3 ? above : (above + 3) * (above + 3) / 12;
}

struct rms_detector {
  double power{};

  void update(double x, double average) noexcept {
    power += average * (x * x - power);
    if (power < 1e-20) {
      power = 0;
    }
  }
};

struct compression_meter {
  double detector{}, reduction{}, dry_energy{}, wet_energy{};
};

struct lift_meter {
  std::array<double, 3> gain{};
  double dry_energy{}, wet_energy{};
};

struct trail_meter {
  std::array<double, std::size(catalog::trail_bands)> peaks{};
};

using imprint_curve = std::array<double, std::size(imprint_bands)>;

struct imprint_meter {
  imprint_curve source{}, output{};
  double level{};
};

} // namespace knf::dsp
