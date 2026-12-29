#pragma once

#include "knf/patch/catalog.hpp"
#include <algorithm>
#include <cstdint>

namespace knf::dsp {
struct trigger {
  struct meter {
    double peak{};
    bool fired{};

    void observe(const control_values& m, bool hit) noexcept {
      peak = std::max(peak, input(m) * .01);
      fired |= hit;
    }
  };

  std::int64_t fired{-1};
  bool armed{true};

  static double input(const control_values& m) noexcept {
    return m.kind() == module_kind::contour ? m.seek() : m.trigger();
  }

  bool crosses(const control_values& m, std::int64_t frame, double rate) noexcept {
    const double level = input(m);
    if (level < .8 * m.threshold()) {
      armed = true;
    }
    if (!armed || level < m.threshold()) {
      return false;
    }
    // Consume an edge during the gap, even when it stays high past the end.
    armed = false;
    if (fired >= 0 && frame - fired < m.gap() * .001 * rate) {
      return false;
    }
    fired = frame;
    return true;
  }
};
} // namespace knf::dsp
