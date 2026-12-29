#pragma once

#include "knf/dsp/effects/halfband.hpp"
#include "knf/dsp/effects/stereo.hpp"

namespace knf::dsp {

struct frequency_offsets {
  double left, right;

  explicit frequency_offsets(const control_values& m) noexcept
      : left(m.shift() - m.spread()), right(m.shift() + m.spread()) {}
};

class shifter {
  struct channel {
    nyquist_guard guard;
    std::array<std::array<double, 18>, 2> bank{};
    unsigned parity{};
    double lag{}, phase{}, hz{}, last{}, active{};

    double step(
        double input,
        double target,
        double loop,
        double speed,
        double period,
        const nyquist_guard::coefficients&
    ) noexcept;
    void clear_tiny_values() noexcept;
  };

  channel left, right;
  double rate{}, feedback{};
  nyquist_guard::coefficients band{};
  stereo_levels mix;

public:
  void run(const control_values&, double rate, stereo_block) noexcept;
};

} // namespace knf::dsp
