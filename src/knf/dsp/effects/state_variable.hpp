#pragma once

#include <cmath>

namespace knf::dsp {

struct state_variable_memory {
  double first{}, second{};

  void clear_tiny() noexcept {
    if (std::abs(first) < 1e-30) {
      first = 0;
    }
    if (std::abs(second) < 1e-30) {
      second = 0;
    }
  }
};

struct state_variable_stage {
  double a, b, c;

  state_variable_stage(double tangent, double damping) {
    a = 1 / (1 + tangent * (tangent + damping));
    b = tangent * a;
    c = tangent * b;
  }

  struct taps {
    double band, low;
  };

  taps advance(double input, double& first, double& second) const noexcept {
    const double delta = input - second;
    const double band = a * first + b * delta;
    const double low = second + b * first + c * delta;

    first = 2 * band - first;
    second = 2 * low - second;
    return {band, low};
  }

  taps advance(double input, state_variable_memory& state) const noexcept {
    return advance(input, state.first, state.second);
  }
};

struct bell_gain {
  double damping, band;

  bell_gain(double width, double root_gain) noexcept
      : damping(width / root_gain), band(damping * (root_gain * root_gain - 1)) {}
};

struct low_shelf {
  double g, band, low;

  low_shelf(double corner, double gain, double damping) noexcept {
    const double a = std::sqrt(gain);
    g = corner / std::sqrt(a);
    band = damping * (a - 1);
    low = gain - 1;
  }
};

} // namespace knf::dsp
