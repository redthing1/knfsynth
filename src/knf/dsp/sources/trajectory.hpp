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
  bool sampled{};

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
  static constexpr unsigned divisions = 4;
  static constexpr unsigned taps = 2 * radius;
  using line = std::array<double, taps>;

  struct tail {
    line audio{}, side{};
  };

  tail full, detail;
  bool split{};
  double last{}, prior{}, power{}, adjacent{}, total{};
  unsigned fill{};

  struct periodic_driver {
    struct forecast {
      double delay{}, confidence{};
    };

    std::array<float, 64> history{};
    unsigned cursor{}, count{};
    double error{}, power{}, previous{};
    bool locked{};

    forecast predict(double sample, double step) noexcept;
  } driver;

  struct {
    double power{}, curvature{};
  } sweep;
};

// a curved phase may cross the same edge more than once inside a single
// sample. the whole stack shares one reconstruction and one history.
class projected_cycle {
  static constexpr unsigned divisions = phase_projection::divisions;

  using moment = cycle_moment;
  using interval = std::array<moment, divisions>;
  using trail = std::array<double, quantum + phase_projection::taps>;

  struct stream {
    trail audio, side;

    void start(const phase_projection::tail&, unsigned n) noexcept;
  };

  template <unsigned n> struct quadrature {
    using points = std::array<double, n>;
    points time;
    // consecutive taps of one node feed adjacent output samples.
    std::array<phase_projection::line, n> filter;

    using half = std::array<double, n / 2>;
    quadrature(half times, half weights) noexcept;

    struct sum {
      points audio, side;

      void add(const points& values, double level, double pan) noexcept {
        for (unsigned k = 0; k < n; ++k) {
          audio[k] += values[k] * level;
          side[k] += values[k] * pan;
        }
      }
    };

    struct bus {
      sum full, detail;
      bool active;
    };

    void project(stream& out, unsigned i, const sum& mix, bool stereo) const noexcept {
      for (unsigned j = 0; j < phase_projection::taps; ++j) {
        double centre = 0, side = 0;
        for (unsigned k = 0; k < n; ++k) {
          centre += mix.audio[k] * filter[k][j];
          side += mix.side[k] * filter[k][j];
        }
        out.audio[i + j] += centre;
        if (stereo) {
          out.side[i + j] += side;
        }
      }
    }
  };

  static const quadrature<2> narrow;
  static const quadrature<4> wide;
  static const quadrature<7> broad;

  struct frame {
    std::array<double, divisions + 1> points;
    std::array<double, divisions> bends;
    double mix, velocity, acceleration, low, high;
    bool active, integrated;
    interval audio, side, detail, detail_side;
    quadrature<2>::bus low_order;
    quadrature<4>::bus mid_order;
    quadrature<7>::bus high_order;

    void trace(
        phase_projection&,
        double increment,
        projection_band,
        const source_input*,
        unsigned i,
        double ahead
    ) noexcept;
    void sinusoid(double step, double factor, double lag, double curvature) noexcept;
    void repeat(
        const phase_projection::periodic_driver&, double delay, double level, double sample
    ) noexcept;
    void measure(phase_projection&, double oldest, bool starting) noexcept;

    struct weights {
      double narrow{}, wide{}, broad{}, arcs{};
    };

    weights sampling(double rate, double slip, double upper) const noexcept;

    double deviation(double time) const noexcept {
      const double x = time * divisions;
      const unsigned j = unsigned(x);
      const phase_arc arc{points[j], points[j + 1], bends[j]};
      return arc.at(x - j);
    }
  };

  std::array<frame, quantum> frames;
  stream full, detail;
  bool enabled{};
  unsigned horizon, detail_start{};

  double lookahead(unsigned i) const noexcept {
    return std::min(double(horizon - i), phase_projection::radius - .5);
  }

  static const std::array<interval, phase_projection::taps> filter;
  static auto kernel() noexcept;
  static void project(trail&, unsigned i, const interval&) noexcept;
  struct arc;

public:
  // all the quadrature points in one interval share a control frame.
  struct phase_batch {
    static constexpr auto capacity = std::tuple_size_v<decltype(broad.time)>;

    std::span<const double> phases, times;
    std::span<double> full, detail;
  };

  explicit projected_cycle(unsigned known) noexcept : horizon(known) {}

  // a hidden outlet can become audible on the very next host call.
  // project every contribution that can reach across that boundary.
  void keep_detail_tail(unsigned frames) noexcept {
    constexpr unsigned history = phase_projection::taps - 1;
    detail_start = frames > history ? frames - history : 0;
  }

  // the projected interval lies ahead of the clock. read the same point
  // on each control ramp, stopping at its last known target.
  double advance(unsigned i) const noexcept {
    return frames[i].mix * lookahead(i);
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
        unsigned i, double phase, double rate, double slip, double upper, const auto& read
    ) const noexcept {
      auto& point = cycle->frames[i];
      const auto mix = point.sampling(rate, slip, upper);
      if (mix.narrow) {
        sample<split>(i, phase, rate, mix.narrow, narrow, point.low_order, read);
      }
      if (mix.wide) {
        sample<split>(i, phase, rate, mix.wide, wide, point.mid_order, read);
      }
      if (mix.broad) {
        sample<split>(i, phase, rate, mix.broad, broad, point.high_order, read);
      }
      if (!mix.arcs) {
        return;
      }

      accumulate<split>(i, phase, rate, mix.arcs, [&](phase_arc path, unsigned j) {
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
    auto levels(unsigned i, double weight) const noexcept {
      const double mix = cycle->control(gain, i);
      const double centre = cycle->control(level, i) * mix * weight;
      const double side = cycle->control(pan, i) * mix * weight;
      return std::array{centre, side};
    }

    // sample the whole interval once for both outputs and both clocks.
    // the lobes land in the same history as the adaptive arc integrals.
    template <bool split, unsigned n>
    void sample(
        unsigned i,
        double phase,
        double rate,
        double weight,
        const quadrature<n>& rule,
        typename quadrature<n>::bus& bus,
        const auto& read
    ) const noexcept {
      const auto& path = cycle->frames[i];
      static_assert(n <= phase_batch::capacity);
      std::array<double, n> phases, times, full, detail;
      for (unsigned k = 0; k < n; ++k) {
        const double t = phase_projection::radius - 1 + rule.time[k];
        const double p = phase + rate * t + path.deviation(rule.time[k]);
        phases[k] = signal::fraction(p);
        times[k] = t;
      }

      const phase_batch nodes{phases, times, full, detail};
      if constexpr (requires { read.batch(nodes); }) {
        read.batch(nodes);
      } else {
        for (unsigned k = 0; k < n; ++k) {
          const auto [value, band] = read(phases[k], times[k]);
          full[k] = value;
          if constexpr (split) {
            detail[k] = band;
          }
        }
      }

      const auto [centre, side] = levels(i, weight);
      if (!bus.active) {
        bus.active = true;
        bus.full = {};
        if constexpr (split) {
          bus.detail = {};
        }
      }
      bus.full.add(full, centre, side);
      if (split && i >= cycle->detail_start) {
        bus.detail.add(detail, centre, side);
      }
    }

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

      frame.integrated = true;
      const auto [centre, side] = levels(i, weight);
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
      phase_projection&,
      std::span<const phase_motion>,
      projection_band,
      bool split = false,
      const source_input* = nullptr
  ) noexcept;
  void finish(phase_projection&, source_output&, unsigned n, const source_input&) noexcept;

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
