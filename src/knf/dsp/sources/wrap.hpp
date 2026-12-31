#pragma once

#include "knf/dsp/sources/trajectory.hpp"
#include "knf/patch/module.hpp"

#include <array>
#include <span>

namespace knf::dsp {

struct wrap_state {
  double turns, peak, fold, core;
};

// one peak and four crossings for every pair of positive and negative thresholds.
class wrap_cycle {
  static constexpr int max_pairs = int(port(module_kind::wrap, "turns")->maximum) / 2;
  std::array<cycle_corner, 1 + 4 * max_pairs> corners;
  unsigned count;
  double start, rise, reset;

public:
  void set(wrap_state, double drive_speed, double peak_speed) noexcept;
  double read(double phase, double rate, phase_motion::sweep) const noexcept;

  std::span<const cycle_corner> breaks() const noexcept {
    return std::span(corners).first(count);
  }
};

// the edge positions are common to a whole unison stack. only the
// correction width depends on the pitch of the individual voice.
class wrap_wave {
  std::array<wrap_cycle, quantum> shapes;
  std::span<const phase_motion> modulation;
  unsigned stride;

public:
  wrap_wave(
      wrap_state&,
      const control_values&,
      const render_slice&,
      bool fresh,
      std::span<const phase_motion>,
      const projected_cycle*
  ) noexcept;

  struct member {
    const wrap_wave& wave;
    projected_cycle::voice send;
    double spread;

    double sample(double p, double step, unsigned i, double weight) const noexcept;

    double operator()(double p, double step, unsigned i) const noexcept {
      return sample(p, step, i, 1.);
    }

    std::array<double, 2> operator()(
        std::array<double, 2> p, std::array<double, 2> rate, unsigned i
    ) const noexcept {
      const double side = spread * .5;
      return {sample(p[0], rate[0], i, 1 - side), sample(p[1], rate[1], i, side)};
    }
  };
};

} // namespace knf::dsp
