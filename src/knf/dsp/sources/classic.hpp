#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/sources/curved.hpp"
#include "knf/dsp/sources/oscillator.hpp"

#include <array>
#include <cstddef>
#include <span>

namespace knf::dsp {

struct classic_ramps {
  ramp shape{}, warp{.5}, pulse_mix{}, duty{.5};
};

class classic_wave {
  // follow the phase of the fundamental through the sweep. both waves
  // arrive at their original phase at the named stops, even with pwm.
  static double rotation(unsigned lower, double width) noexcept {
    switch (lower) {
    case 0:
      return -.25;
    case 1:
      return .5 * width - .5;
    case 2:
      return -.25 - .5 * width;
    default:
      return .5 * width - .25;
    }
  }

  struct point {
    unsigned lower, end;
    double mix, first, second;
  };

  std::array<point, quantum> points;
  std::array<cycle_bend, quantum> bends;
  ramp warp, pulse_mix, duty;
  bool adding;
  std::span<const phase_motion> modulation;

  struct sweep {
    double shift, amount;
  };

  // a rising saw can share the pulse's reset edge. its rise is two per cycle.
  struct pulse_layer {
    std::span<const double> clock;
    double rise;
  };

  static sweep movement(double step, const phase_motion& motion) noexcept {
    // shallow fm needs a steady taper. as the phase begins to reverse,
    // use the local velocity for bandwidth alone. never change the phase.
    const double scale = 1 / std::max(step, .0001);
    const double excursion = motion.peak * scale;
    if (excursion <= .25) {
      return {motion.mean, 0};
    }

    const double change = swept_edges.radius * motion.change * scale;
    if (excursion >= 1) {
      return {motion.shift, signal::smoothstep(signal::unit(change))};
    }

    const double depth = signal::smoothstep((excursion - .25) / .75);
    const double shift = motion.mean + depth * (motion.shift - motion.mean);
    return {shift, signal::smoothstep(signal::unit(change * depth))};
  }

  // a dc term here would detune a downstream fm carrier and change
  // the bias of a driven filter as the edges move.
  template <unsigned stop, bool extra, bool local, bool modulated = false, std::size_t n>
  void apply(
      std::span<double, n> phase, double rate, unsigned start, const pulse_layer* layer
  ) const noexcept {
    if constexpr (stop == 0 || stop == 4) {
      return curved_wave<stop == 4>::template render<local>(phase, rate, bends.data() + start);
    }

    const double moving = rate - (extra ? duty.step : warp.step);
    for (unsigned i = 0; i < phase.size(); ++i) {
      const auto edge = modulated ? movement(rate, modulation[start + i]) : sweep{};
      const auto correct = [&](double pos, double nominal, double jump, double slope = 0) {
        if constexpr (!modulated) {
          return edges.periodic<local>(pos, std::abs(nominal), jump, slope);
        }

        // use relative velocity for the moving edge, including backwards travel.
        return swept_edge(pos, nominal + edge.shift, edge.amount, jump, slope);
      };

      const auto& bend = bends[start + i];
      const double p = extra ? layer->clock[i] : phase[i];
      const double w = extra ? duty(start + i) : bend.width;
      const double split = signal::fraction(p - w);

      if constexpr (stop == 3) {
        // the original pulse stop jumps up by two at reset. a positive
        // layer has the opposite polarity, reinforcing a rising saw.
        const double amount = extra ? pulse_mix(start + i) : -2.;
        const double rise = extra ? layer->rise : 0;
        const double value = rise * (p - .5) + amount * (w - double(p < w));
        phase[i] = value + correct(p, rate, -rise - amount) + correct(split, moving, amount);
      } else {
        constexpr bool triangle = stop == 1;
        const double saw = triangle ? 0 : 2 * p - 1;
        const double amount = triangle ? 1 : .5 - w;
        const double jump = triangle ? 0 : -2;
        if (!amount) {
          phase[i] = saw + correct(p, rate, jump);
          continue;
        }

        const double slope = triangle ? bend.triangle_slope : bend.saw_slope;
        const double peak = bend.position(p, 2) - 1;
        phase[i] = saw + amount * peak + correct(p, rate, jump, slope) +
                   correct(split, moving, 0, -slope);
      }
    }
  }

  template <unsigned stop, bool extra = false, std::size_t n>
  void render_stop(
      std::span<double, n> phase,
      double step,
      unsigned start,
      const pulse_layer* layer = nullptr
  ) const noexcept {
    const bool sine = stop == 0 && bends[start].width == .5 && !warp.step;
    if (!modulation.empty() && !sine) {
      if constexpr (stop == 0 || stop == 4) {
        for (unsigned i = 0; i < phase.size(); ++i) {
          // widen the curved wave's taper as the edge bandwidth opens.
          const auto [shift, amount] = movement(step, modulation[start + i]);
          const double width = 1 - (1 - edge_bandwidth) * amount;
          const double rate = std::min(.5, std::abs(step + shift) * width);
          apply<stop, extra, false>(std::span<double, 1>(&phase[i], 1), rate, start + i, layer);
        }
        return;
      } else {
        return apply<stop, extra, false, true>(phase, step, start, layer);
      }
    }
    if constexpr (n == std::dynamic_extent) {
      const auto motion = extra ? duty.step : warp.step;
      if (edges.local(step) && edges.local(std::abs(step - motion))) {
        return apply<stop, extra, true>(phase, step, start, layer);
      }
    }
    apply<stop, extra, false>(phase, step, start, layer);
  }

  template <std::size_t n>
  void tone(
      unsigned stop, std::span<double, n> phase, double step, unsigned start
  ) const noexcept {
    switch (stop) {
    case 0:
      return render_stop<0>(phase, step, start);
    case 1:
      return render_stop<1>(phase, step, start);
    case 2:
      return render_stop<2>(phase, step, start);
    case 3:
      return render_stop<3>(phase, step, start);
    default:
      return render_stop<4>(phase, step, start);
    }
  }

  template <std::size_t n>
  void morph(std::span<double, n> phase, double step, unsigned start) const noexcept {
    const auto& shape = points[start];
    std::array<double, n == std::dynamic_extent ? quantum : n> upper;
    for (unsigned i = 0; i < phase.size(); ++i) {
      const auto& p = points[start + i];
      upper[i] = signal::fraction(phase[i] + p.second);
      phase[i] = signal::fraction(phase[i] + p.first);
    }

    tone(shape.lower, phase, step, start);
    tone(shape.lower + 1, std::span<double, n>(upper.data(), phase.size()), step, start);

    for (unsigned i = 0; i < phase.size(); ++i) {
      phase[i] += (upper[i] - phase[i]) * points[start + i].mix;
    }
  }

  template <std::size_t n>
  void run(std::span<double, n> phase, double step, unsigned start) const noexcept {
    const auto& shape = points[start];
    const auto primary = [&] {
      if (shape.mix) {
        morph(phase, step, start);
      } else {
        tone(shape.lower, phase, step, start);
      }
    };

    if (!adding) {
      return primary();
    }

    // combine coincident jumps before bandlimiting the plain saw.
    const bool saw = shape.lower == 2 && !shape.mix && warp.start == .5 && !warp.step;
    const pulse_layer overlay{phase, saw ? 2. : 0.};
    if (saw) {
      return render_stop<3, true>(phase, step, start, &overlay);
    }

    // morphing may rotate both stops. read the pulse first.
    std::array<double, n == std::dynamic_extent ? quantum : n> pulse;
    const std::span<double, n> layer(pulse.data(), phase.size());
    render_stop<3, true>(layer, step, start, &overlay);

    primary();
    for (unsigned i = 0; i < phase.size(); ++i) {
      phase[i] += pulse[i];
    }
  }

public:
  explicit classic_wave(
      classic_ramps controls, unsigned n = quantum, std::span<const phase_motion> shifts = {}
  ) noexcept
      : warp(controls.warp), pulse_mix(controls.pulse_mix), duty(controls.duty),
        adding(pulse_mix.start || pulse_mix.step), modulation(shifts) {
    const auto shape = controls.shape;

    // every unison member sees the same control ramps. remember where
    // each stop or blend ends so we can evaluate whole runs of phases.
    for (unsigned end = n; end > 0; --end) {
      const unsigned i = end - 1;
      const double position = std::clamp(shape(i), 0., 4.);
      const auto lower = unsigned(position);
      const double mix = position - lower;
      const double w = warp(i);
      const double turn = rotation(lower, w);

      bends[i] = cycle_bend::at(w);
      auto& p = points[i];
      p = {lower, end, mix, turn * mix, turn * (mix - 1)};

      if (!shape.step && !warp.step) {
        std::fill_n(points.begin(), n - 1, p);
        std::fill_n(bends.begin(), n - 1, bends[i]);
        return;
      }

      if (end < n && points[end].lower == lower && bool(points[end].mix) == bool(mix)) {
        p.end = points[end].end;
      }
    }
  }

  void render(std::span<double> phase, double step) const noexcept {
    unsigned start = 0;
    while (start < phase.size()) {
      const unsigned end = std::min(points[start].end, unsigned(phase.size()));
      run(phase.subspan(start, end - start), step, start);
      start = end;
    }
  }

  // fractional sync samples the same point at several phases around a reset.
  double operator()(double phase, double step, unsigned i) const noexcept {
    run(std::span<double, 1>(&phase, 1), step, i);
    return phase;
  }

  template <std::size_t n>
  std::array<double, n> operator()(
      std::array<double, n> phase, const std::array<double, n>& step, unsigned i
  ) const noexcept {
    for (unsigned k = 0; k < n; ++k) {
      phase[k] = (*this)(phase[k], step[k], i);
    }
    return phase;
  }
};

} // namespace knf::dsp
