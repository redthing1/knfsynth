#pragma once

#include "knf/dsp/effects/dynamics.hpp"
#include "knf/dsp/effects/stereo.hpp"

namespace knf::dsp {

class lift {
  using bands = std::array<double, 3>;

  struct filter {
    double band{}, low{};
    void step(double input, double g) noexcept;
    void clear_tiny() noexcept;
  };

  struct crossover {
    filter first, second;
    std::array<double, 2> split(double input, double g) noexcept;
  };

  struct channel {
    crossover lower, upper;
    filter bass, treble;
    bands detect(double x, double lo, double hi) noexcept;
    void clear_tiny() noexcept;
  };

  struct shelf {
    double g, band, low;
    shelf(double edge, double ratio) noexcept;
    double apply(filter&, double x) const noexcept;
  };

  struct band {
    rms_detector left, right;
    double goal{}, movement{}, target{1}, gain{1};
  };

  std::array<band, 3> section;
  channel left, right;
  double lower{}, upper{}, trim{};
  unsigned tick{};
  lift_meter meter;

public:
  void run(const control_values&, double rate, stereo_block, unsigned outlet = 0) noexcept;
  lift_meter take_meter() noexcept;
};

} // namespace knf::dsp
