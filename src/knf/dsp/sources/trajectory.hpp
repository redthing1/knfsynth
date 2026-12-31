#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/sources/cycle_integral.hpp"
#include "knf/dsp/sources/edges.hpp"
#include "knf/dsp/sources/slice.hpp"

#include <algorithm>
#include <array>
#include <span>

namespace knf::dsp {

struct cycle_bend;
struct source_input;
struct source_output;

// two straight segments with an optional centred parabola over the cycle.
// the parabola adds no dc and changes the slope jump only at reset.
struct cycle_edges {
  double width, reset, split, slope, bow{};

  double reset_slope() const noexcept {
    return slope - 2 * bow;
  }

  struct segment {
    double rise, offset;
  };

  // z is width - 1 before the split, width after it.
  segment line(double z) const noexcept {
    return {-(reset + split) - slope * z, (split + .5 * slope * z) * z};
  }
};

struct cycle_corner {
  double phase, velocity, jump, slope;
};

struct projection_band {
  double step{}, partials{1};

  // the highest carrier and the partial most sensitive to modulation
  // may belong to different members. bound the two terms independently.
  void include(projection_band member) noexcept {
    const double high = std::max(step * partials, member.step * member.partials);
    partials = std::max(partials, member.partials);
    if (partials) {
      step = high / partials;
    }
  }
};

struct phase_projection {
  static constexpr unsigned radius = 8;
  static constexpr unsigned taps = 2 * radius;
  using line = std::array<double, taps>;

  struct tail {
    line audio{}, side{};
  };

  tail full, detail;
  bool split{};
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
  bool enabled{};
  unsigned horizon;

  static const std::array<interval, phase_projection::taps> filter;
  static auto kernel() noexcept;
  struct arc;

public:
  explicit projected_cycle(unsigned known) noexcept : horizon(known) {}

  // the projected interval lies ahead of the clock. read the same point
  // on each control ramp, stopping at its last known target.
  double advance(unsigned i) const noexcept {
    return frames[i].mix * std::min(double(horizon - i), phase_projection::radius - .5);
  }

  double control(ramp value, unsigned i) const noexcept {
    if (!value.step) {
      return value.start;
    }
    return value(i) + advance(i) * value.step;
  }

  bool active(unsigned i) const noexcept {
    return frames[i].active;
  }

  double direct(unsigned i) const noexcept {
    return 1 - frames[i].mix;
  }

  struct voice {
    projected_cycle* cycle;
    ramp level, pan;
    ramp gain{1};

    template <bool selected = false>
    double smooth(
        unsigned i, double phase, double rate, double weight, double upper, const auto& wave
    ) const noexcept {
      return add<selected>(i, phase, rate, weight, [&](phase_arc path) {
        return path.smooth<1>(upper, [&](double p, double) { return std::array{wave(p)}; })[0];
      });
    }

    // the two clocks receive the same deviation. their unmodulated
    // difference advances continuously between quadrature points.
    template <bool split>
    void together(
        unsigned i, double phase, double rate, double upper, const auto& read
    ) const noexcept {
      accumulate<split>(i, phase, rate, 1., [&](phase_arc path, unsigned j) {
        const auto points = path.smooth<split ? 2 : 1>(upper, [&](double p, double u) {
          const double t = phase_projection::radius - 1 + (j + u) / divisions;
          const auto [full, band] = read(p, t);
          return std::array{full, band};
        });
        return outputs{points.front(), points.back()};
      });
    }

    double linear(
        unsigned i, double phase, double rate, double weight, cycle_edges
    ) const noexcept;
    double piecewise(
        unsigned i, double phase, double rate, double weight, std::span<const cycle_corner>
    ) const noexcept;
    double curved(
        unsigned i, double p, double rate, double weight, const cycle_bend& bend, bool fold
    ) const noexcept;

  private:
    struct outputs {
      moment full, band;
    };

    template <bool selected = false>
    double add(
        unsigned i, double p, double rate, double weight, const auto& integrate
    ) const noexcept {
      return accumulate<selected>(i, p, rate, weight, [&](phase_arc path, unsigned) {
        const auto point = integrate(path);
        return outputs{point, point};
      });
    }

    template <bool selected>
    double accumulate(
        unsigned i, double p, double rate, double weight, const auto& integrate
    ) const noexcept {
      auto& frame = cycle->frames[i];
      if (!frame.active) {
        return 1;
      }

      const double mix = cycle->control(gain, i);
      const double centre = cycle->control(level, i) * mix * weight;
      const double side = cycle->control(pan, i) * mix * weight;
      const double origin = p + rate * (phase_projection::radius - 1);
      double left = origin + frame.points[0];
      for (unsigned j = 0; j < divisions; ++j) {
        const double right = origin + double(j + 1) / divisions * rate + frame.points[j + 1];
        const auto [point, band] = integrate(phase_arc{left, right, frame.bends[j]}, j);
        frame.audio[j].add(point, centre);
        frame.side[j].add(point, side);
        if constexpr (selected) {
          frame.detail[j].add(band, centre);
          frame.detail_side[j].add(band, side);
        }
        left = right;
      }
      return cycle->direct(i);
    }
  };

  void prepare(
      phase_projection&, std::span<const phase_motion>, projection_band, bool split = false
  ) noexcept;
  void finish(
      phase_projection&, source_output&, unsigned n, const source_input&
  ) const noexcept;

  bool active() const noexcept {
    return enabled;
  }
};

// both clocks share one projection bus. match their contribution to
// the direct blend before the stack's reconstruction filter runs.
template <typename Wave> struct projected_wave {
  const Wave& wave;
  projected_cycle::voice send;
  double spread;

  double operator()(double p, double step, unsigned i) const noexcept {
    return wave.sample(p, step, i, send, 1.);
  }

  std::array<double, 2> operator()(
      std::array<double, 2> p, std::array<double, 2> rate, unsigned i
  ) const noexcept {
    const double side = spread * .5;
    return {
        wave.sample(p[0], rate[0], i, send, 1 - side), wave.sample(p[1], rate[1], i, send, side)
    };
  }
};

} // namespace knf::dsp
