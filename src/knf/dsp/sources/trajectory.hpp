#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/sources/cycle_integral.hpp"
#include "knf/dsp/sources/slice.hpp"

#include <algorithm>
#include <array>
#include <span>

namespace knf::dsp {

struct cycle_bend;
struct source_input;
struct source_output;
struct phase_motion;

// the two corners of a piecewise-linear cycle. the slope change at
// the second corner is the negative of the change at reset.
struct cycle_edges {
  double width, reset, split, slope;
};

struct projection_band {
  double step{}, partials{1};
};

struct phase_projection {
  static constexpr unsigned radius = 8;
  static constexpr unsigned taps = 2 * radius;
  using line = std::array<double, taps>;

  struct tail {
    line audio{}, side{};
  };

  tail full;
  double last{}, prior{}, power{}, product{}, total{};
  unsigned fill{};
};

// a curved phase may cross the same edge more than once inside a single
// sample. project one interval at a time, then filter the whole stack once.
class projected_cycle {
  static constexpr unsigned divisions = 4;

  using moment = cycle_moment;
  using interval = std::array<moment, divisions>;

  struct frame {
    std::array<double, divisions + 1> points;
    std::array<double, divisions> bends;
    double mix;
    bool active;
    interval audio, side, detail, detail_side;

    void trace(phase_projection&, double increment, projection_band) noexcept;
  };

  std::array<frame, quantum> frames;
  phase_projection::tail* detail{};
  bool enabled{};
  unsigned horizon;

  static const std::array<interval, phase_projection::taps> filter;
  static auto kernel() noexcept;
  struct arc;

public:
  explicit projected_cycle(unsigned known) noexcept : horizon(known) {}

  // the projected interval lies ahead of the clock. read the same point
  // on each control ramp, stopping at its last known target.
  double control(ramp value, unsigned i) const noexcept {
    if (!value.step) {
      return value.start;
    }
    const double lead =
        frames[i].mix * std::min(double(horizon - i), phase_projection::radius - .5);
    return value(i) + lead * value.step;
  }

  double direct(unsigned i) const noexcept {
    return 1 - frames[i].mix;
  }

  struct voice {
    projected_cycle* cycle;
    ramp level, pan;
    double gain;

    template <bool selected = false>
    double smooth(
        unsigned i, double phase, double rate, double weight, double upper, const auto& wave
    ) const noexcept {
      return add<selected>(i, phase, rate, weight, [&](phase_arc path) {
        return path.smooth(upper, wave);
      });
    }

    double linear(
        unsigned i, double phase, double rate, double weight, cycle_edges
    ) const noexcept;
    double curved(
        unsigned i, double p, double rate, double weight, const cycle_bend& bend, bool fold
    ) const noexcept;

  private:
    template <bool selected = false>
    double add(
        unsigned i, double p, double rate, double weight, const auto& integrate
    ) const noexcept {
      auto& frame = cycle->frames[i];
      if (!frame.active) {
        return 1;
      }

      const double centre = cycle->control(level, i) * gain * weight;
      const double side = cycle->control(pan, i) * gain * weight;
      const double origin = p + rate * (phase_projection::radius - 1);
      double left = origin + frame.points[0];
      for (unsigned j = 0; j < divisions; ++j) {
        const double right = origin + double(j + 1) / divisions * rate + frame.points[j + 1];
        const auto point = integrate(phase_arc{left, right, frame.bends[j]});
        frame.audio[j].add(point, centre);
        frame.side[j].add(point, side);
        if constexpr (selected) {
          frame.detail[j].add(point, centre);
          frame.detail_side[j].add(point, side);
        }
        left = right;
      }
      return cycle->direct(i);
    }
  };

  void prepare(
      phase_projection&,
      std::span<const phase_motion>,
      projection_band,
      phase_projection::tail* split = nullptr
  ) noexcept;
  void finish(
      phase_projection&, source_output&, unsigned n, const source_input&
  ) const noexcept;

  bool active() const noexcept {
    return enabled;
  }
};

} // namespace knf::dsp
