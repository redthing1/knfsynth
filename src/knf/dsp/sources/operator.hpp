#pragma once

#include "knf/dsp/sources/trajectory.hpp"
#include "knf/patch/module.hpp"

#include <array>

namespace knf::dsp {

struct operator_state {
  double feedback, harmonic, core;
};

// every member follows the same sweep across feedback and return harmonic.
// pitch and external phase motion select the bandwidth separately for each clock.
class operator_wave {
  struct shape {
    const float* first;
    unsigned stride;
    float across, down;
    double root;

    double band(double phase, const wavetable::band&) const noexcept;
    double read(double phase, wavetable::layout::pass) const noexcept;
  };

  std::array<shape, quantum> shapes;
  unsigned stride;
  std::span<const phase_motion> modulation;

public:
  static void prepare();
  static projection_band range(const control_values&, double rate) noexcept;

  operator_wave(
      operator_state&,
      const control_values&,
      const render_slice&,
      bool fresh,
      std::span<const phase_motion>,
      const projected_cycle*
  ) noexcept;

  double sample(
      double phase, double step, unsigned i, const projected_cycle::voice&, double weight
  ) const noexcept;
};

} // namespace knf::dsp
