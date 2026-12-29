#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/sources/charge.hpp"
#include "knf/dsp/sources/curved.hpp"
#include "knf/dsp/sources/oscillator.hpp"

#include <array>
#include <cstddef>
#include <span>

namespace knf::dsp {

class classic_wave {
  // follow the phase of the fundamental through the sweep. both waves
  // arrive at their original phase at the named stops, even with pwm.
  static ramp rotation(unsigned lower, ramp width) noexcept {
    switch (lower) {
    case 0:
      return {-.25};
    case 1:
      return {.5 * width.start - .5, .5 * width.step};
    case 2:
      return {-.25 - .5 * width.start, -.5 * width.step};
    default:
      return {.5 * width.start - .25, .5 * width.step};
    }
  }

  struct point {
    unsigned lower, end;
    double mix, first, second;

    bool uses(unsigned stop) const noexcept {
      return lower == stop || (mix && lower + 1 == stop);
    }

    double level(unsigned stop) const noexcept {
      return stop == lower ? 1 - mix : mix;
    }
  };

  std::array<point, quantum> points;
  std::array<cycle_bend, quantum> bends;
  std::array<cycle_charge, quantum> charges;
  ramp shape, warp, pulse_mix, duty;
  double rotation_bound;
  bool adding, charging;
  unsigned charge_stride;
  std::span<const phase_motion> modulation;
  projected_cycle* projector;

  double read(ramp value, unsigned i) const noexcept {
    return projector ? projector->control(value, i) : value(i);
  }

  static constexpr bool has_jump(unsigned stop) noexcept {
    return stop == 2 || stop == 3;
  }

  // a reset predicted on the far side of a stop uses the wrong velocity.
  // replace only that part of the edge filter, including a turn back.
  struct crossing {
    double frame{}, delta{};

    double correction(
        unsigned i, double pos, double speed, double jump, double slew
    ) const noexcept {
      const double time = frame - i;
      const double reach = edges.radius - std::abs(time);
      if (reach <= 0 || !edges.local(std::abs(speed)) ||
          !edges.local(std::abs(speed + delta))) {
        return 0;
      }

      // at the stop itself we use the upper segment. the other segment
      // lies in the past for a rising sweep, in the future for a fall.
      const double x = signal::fraction(pos + speed * time + .5) - .5;
      const double other = time ? time : -slew;

      const auto beyond = [&](double v) {
        const double rate = std::abs(v);
        if ((x < 0) == (v * other < 0) || std::abs(x) >= rate * reach) {
          return 0.;
        }
        const double distance = std::abs(x) + rate * std::abs(time);
        return edges.periodic<true>(distance, rate, x < 0 ? -jump : jump);
      };
      return beyond(speed + delta) - beyond(speed);
    }
  };

  crossing crossing_at(
      unsigned stop, unsigned first, unsigned last, double slew
  ) const noexcept {
    if (!has_jump(stop) || !slew || !modulation.empty()) {
      return {};
    }

    const double frame = (stop - shape.start) / shape.step;
    if (frame <= double(first) - edges.radius || frame >= last + edges.radius) {
      return {};
    }

    const ramp width{warp.start + frame * warp.step};
    const double change = rotation(stop, width).start - rotation(stop - 1, width).start;
    return {frame, slew * change};
  }

  struct run_context {
    ramp speed;
    unsigned start;
    const projected_cycle::voice* output{};
    crossing corner{};
  };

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
    const double scale = 1 / std::max(std::abs(step), .0001);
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

  // level matching and droop are shared across unison, double and
  // fractional sync. hold one setting until a control starts moving.
  void prepare_charge(ramp control, unsigned n) noexcept {
    for (unsigned i = 0; i < n; ++i) {
      auto& frame = charges[i];
      const double amount = read(control, i);
      if (points[i].uses(2)) {
        frame.saw = cycle_charge::ramp(bends[i].width, amount);
      }
      if (points[i].uses(3)) {
        frame.square = cycle_charge::pulse(bends[i].width, -2., amount);
      }
      if (adding) {
        frame.overlay = cycle_charge::pulse(read(duty, i), read(pulse_mix, i), amount);
      }
    }
  }

  enum class rate_mode { fixed, moving, crossing, modulated };

  // a dc term here would detune a downstream fm carrier and change
  // the bias of a driven filter as the edges move.
  template <
      unsigned stop,
      bool extra,
      bool local,
      rate_mode mode = rate_mode::fixed,
      bool shaped = false,
      std::size_t n>
  void apply(
      std::span<double, n> phase, const run_context& context, const pulse_layer* layer
  ) const noexcept {
    if constexpr (!shaped && has_jump(stop)) {
      if (charging) {
        return apply<stop, extra, local, mode, true>(phase, context, layer);
      }
    }

    const auto [speed, start, output, corner] = context;
    if constexpr (stop == 0 || stop == 4) {
      return curved_wave<stop == 4>::template render<local>(
          phase, std::abs(speed.start), bends.data() + start
      );
    }

    constexpr bool fixed_block = mode == rate_mode::fixed && n == std::dynamic_extent;
    if constexpr (fixed_block && !extra) {
      if constexpr (has_jump(stop)) {
        if (corner.delta) {
          return apply<stop, extra, local, rate_mode::crossing, shaped>(phase, context, layer);
        }
      }
      if (speed.step) {
        return apply<stop, extra, local, rate_mode::moving, shaped>(phase, context, layer);
      }
    }

    constexpr bool modulated = mode == rate_mode::modulated;
    for (unsigned i = 0; i < phase.size(); ++i) {
      const double rate = fixed_block || extra ? speed.start : read(speed, start + i);
      const double moving = rate - (extra ? duty.step : warp.step);
      const auto& bend = bends[start + i];
      const double p = extra ? layer->clock[i] : phase[i];
      const double w = extra ? read(duty, start + i) : bend.width;
      const double rise = extra ? layer->rise : 0;
      const cycle_edges corners = [&] {
        if constexpr (shaped) {
          const auto& frame = charges[(start + i) * charge_stride];
          if constexpr (stop == 2) {
            return frame.saw.edges(w, bend.saw_slope);
          } else {
            const auto& pulse = extra ? frame.overlay : frame.square;
            return pulse.edges(w, rise ? &frame.saw : nullptr);
          }
        } else if constexpr (stop == 3) {
          // a positive layer opposes the pulse stop, reinforcing a rising saw.
          const double amount = extra ? read(pulse_mix, start + i) : -2.;
          return cycle_edges{w, -rise - amount, amount, 0};
        } else if constexpr (stop == 1) {
          return cycle_edges{w, 0, 0, bend.triangle_slope};
        } else {
          return cycle_edges{w, -2, 0, bend.saw_slope};
        }
      }();

      double direct = 1;
      if constexpr (modulated && n == std::dynamic_extent) {
        if (output) {
          const double gain = extra ? 1. : points[start + i].level(stop);
          direct = output->linear(start + i, p, rate, gain, corners);
          if (!direct) {
            phase[i] = 0;
            continue;
          }
        }
      }

      const auto edge = modulated ? movement(rate, modulation[start + i]) : sweep{};
      const auto correct = [&](double pos, double nominal, double jump, double slope = 0) {
        if constexpr (!modulated) {
          const double value = edges.periodic<local>(pos, std::abs(nominal), jump, slope);
          if constexpr ((mode == rate_mode::crossing || n == 1) && !extra && has_jump(stop)) {
            if (corner.delta && jump) {
              return value + corner.correction(start + i, pos, nominal, jump, shape.step);
            }
          }
          return value;
        }

        // use relative velocity for the moving edge, including backwards travel.
        return swept_edge(pos, nominal + edge.shift, edge.amount, jump, slope);
      };

      const double split = signal::fraction(p - w);
      if constexpr (shaped) {
        const double x = p - .5;
        const double centre = 1. / 12 - 2 * edges.slope_mean(rate);
        const double curve = corners.bow * (x * x - centre);
        const double reset = correct(p, rate, corners.reset, corners.reset_slope());
        if constexpr (stop == 2) {
          if (!corners.slope) {
            phase[i] = direct * (curve - corners.reset * x + reset);
            continue;
          }
        }
        const auto [slope, offset] = corners.line(w - double(p < w));
        phase[i] = direct * (curve + slope * x + offset + reset +
                             correct(split, moving, corners.split, -corners.slope));
      } else if constexpr (stop == 3) {
        const double value = rise * (p - .5) + corners.split * (w - double(p < w));
        phase[i] = direct * (value + correct(p, rate, corners.reset) +
                             correct(split, moving, corners.split));
      } else {
        constexpr bool triangle = stop == 1;
        const double saw = triangle ? 0 : 2 * p - 1;
        const double amount = triangle ? 1 : .5 - w;
        if (!amount) {
          phase[i] = direct * (saw + correct(p, rate, corners.reset));
          continue;
        }

        const double peak = bend.position(p, 2) - 1;
        phase[i] =
            direct * (saw + amount * peak + correct(p, rate, corners.reset, corners.slope) +
                      correct(split, moving, 0, -corners.slope));
      }
    }
  }

  template <unsigned stop, bool extra = false, std::size_t n>
  void render_stop(
      std::span<double, n> phase, const run_context& context, const pulse_layer* layer = nullptr
  ) const noexcept {
    const auto [speed, start, output, corner] = context;
    const bool sine = stop == 0 && bends[start].width == .5 && !warp.step;
    if ((stop == 4 && speed.step) || (!modulation.empty() && (!sine || output))) {
      if constexpr (stop == 0 || stop == 4) {
        for (unsigned i = 0; i < phase.size(); ++i) {
          const double step = read(speed, start + i);
          double direct = 1;
          if constexpr (n == std::dynamic_extent) {
            if (output) {
              const double gain = points[start + i].level(stop);
              direct =
                  output->curved(start + i, phase[i], step, gain, bends[start + i], stop == 4);
              if (!direct) {
                phase[i] = 0;
                continue;
              }
            }
          }
          // widen the curved wave's taper as the edge bandwidth opens.
          const auto [shift, amount] =
              modulation.empty() ? sweep{} : movement(step, modulation[start + i]);
          const double width = 1 - (1 - edge_bandwidth) * amount;
          const double rate = std::min(.5, std::abs(step + shift) * width);
          apply<stop, extra, false>(
              std::span<double, 1>(&phase[i], 1), {{rate}, start + i}, layer
          );
          phase[i] *= direct;
        }
        return;
      } else {
        return apply<stop, extra, false, rate_mode::modulated>(phase, context, layer);
      }
    }
    if constexpr (n == std::dynamic_extent) {
      const auto motion = extra ? duty.step : warp.step;
      const auto local = [&](double rate) {
        return edges.local(std::abs(rate)) && edges.local(std::abs(rate - motion));
      };
      if (local(speed.start) &&
          (!speed.step || local(speed(start + unsigned(phase.size()) - 1)))) {
        return apply<stop, extra, true>(phase, context, layer);
      }
    }
    apply<stop, extra, false>(phase, context, layer);
  }

  template <std::size_t n>
  void tone(
      unsigned stop, std::span<double, n> phase, const run_context& context
  ) const noexcept {
    switch (stop) {
    case 0:
      return render_stop<0>(phase, context);
    case 1:
      return render_stop<1>(phase, context);
    case 2:
      return render_stop<2>(phase, context);
    case 3:
      return render_stop<3>(phase, context);
    default:
      return render_stop<4>(phase, context);
    }
  }

  template <std::size_t n>
  void morph(std::span<double, n> phase, const run_context& context) const noexcept {
    const auto start = context.start;
    const auto lower = points[start].lower;

    // keep the taper steady while the sweep fits inside its transition band.
    auto first = context, second = context;
    const double margin = context.speed.start * (1 - edge_bandwidth);
    if (rotation_bound > margin) {
      const auto amount =
          rotation_bound >= 2 * margin ? 1.0 : signal::smoothstep(rotation_bound / margin - 1);

      // differentiate the phase offset turn * mix. when both controls
      // move the two speeds have the same slope but different origins.
      const auto turn = rotation(lower, warp);
      const double offset = shape.start - lower;
      const double drift = turn.start * shape.step + offset * turn.step;

      first.speed.start += amount * drift;
      second.speed.start += amount * (drift - turn.step);
      first.speed.step = second.speed.step = 2 * amount * turn.step * shape.step;

      const unsigned last = start + unsigned(phase.size()) - 1;
      const double slew = amount * shape.step;
      first.corner = crossing_at(lower, start, last, -slew);
      second.corner = crossing_at(lower + 1, start, last, slew);
    }

    if (!points[start].mix) {
      return tone(lower, phase, first);
    }

    std::array<double, n == std::dynamic_extent ? quantum : n> upper;
    for (unsigned i = 0; i < phase.size(); ++i) {
      const auto& p = points[start + i];
      upper[i] = signal::fraction(phase[i] + p.second);
      phase[i] = signal::fraction(phase[i] + p.first);
    }

    tone(lower, phase, first);
    tone(lower + 1, std::span<double, n>(upper.data(), phase.size()), second);

    for (unsigned i = 0; i < phase.size(); ++i) {
      phase[i] += (upper[i] - phase[i]) * points[start + i].mix;
    }
  }

  template <std::size_t n>
  void run(std::span<double, n> phase, const run_context& context) const noexcept {
    const auto start = context.start;
    const auto& selection = points[start];
    const auto primary = [&] {
      if (selection.mix || (shape.step && has_jump(selection.lower))) {
        morph(phase, context);
      } else {
        tone(selection.lower, phase, context);
      }
    };

    if (!adding) {
      return primary();
    }

    // combine coincident jumps before bandlimiting the plain saw.
    const bool saw =
        selection.lower == 2 && !selection.mix && !shape.step && warp.start == .5 && !warp.step;
    const pulse_layer overlay{phase, saw ? 2. : 0.};
    if (saw) {
      return render_stop<3, true>(phase, context, &overlay);
    }

    // morphing may rotate both stops. read the pulse first.
    std::array<double, n == std::dynamic_extent ? quantum : n> pulse;
    const std::span<double, n> layer(pulse.data(), phase.size());
    render_stop<3, true>(layer, context, &overlay);

    primary();
    for (unsigned i = 0; i < phase.size(); ++i) {
      phase[i] += pulse[i];
    }
  }

public:
  explicit classic_wave(
      classic_ramps controls,
      unsigned n = quantum,
      std::span<const phase_motion> shifts = {},
      projected_cycle* bus = nullptr
  ) noexcept
      : shape(controls.shape), warp(controls.warp), pulse_mix(controls.pulse_mix),
        duty(controls.duty), adding(pulse_mix.start || pulse_mix.step),
        charging(controls.charge.start || controls.charge.step), modulation(shifts),
        projector(bus) {
    // at most 3/4 turn per stop and 1/2 turn per unit width.
    rotation_bound = .75 * std::abs(shape.step) + .5 * std::abs(warp.step);

    // remember where each stop or blend ends to evaluate whole runs of phases.
    for (unsigned end = n; end > 0; --end) {
      const unsigned i = end - 1;
      const double position = std::clamp(read(shape, i), 0., 4.);
      const auto lower = unsigned(position);
      const double mix = position - lower;
      const double w = read(warp, i);
      const double turn = rotation(lower, {w}).start;

      bends[i] = cycle_bend::at(w);
      auto& p = points[i];
      p = {lower, end, mix, turn * mix, turn * (mix - 1)};

      if (!shape.step && !warp.step) {
        std::fill_n(points.begin(), n - 1, p);
        std::fill_n(bends.begin(), n - 1, bends[i]);
        break;
      }

      if (end < n && points[end].lower == lower && bool(points[end].mix) == bool(mix)) {
        p.end = points[end].end;
      }
    }

    if (charging) {
      charge_stride =
          shape.step || warp.step || controls.charge.step || duty.step || pulse_mix.step;
      prepare_charge(controls.charge, charge_stride ? n : 1);
    }
  }

  void render(
      std::span<double> phase, double step, const member_shift& shift = {}, double gain = 1
  ) const noexcept {
    projected_cycle::voice send{projector, shift.level, shift.pan, gain};
    const auto* output = projector ? &send : nullptr;
    unsigned start = 0;
    while (start < phase.size()) {
      const unsigned end = std::min(points[start].end, unsigned(phase.size()));
      run(phase.subspan(start, end - start), {{step}, start, output});
      start = end;
    }
  }

  // fractional sync samples the same point at several phases around a reset.
  double operator()(double phase, double step, unsigned i) const noexcept {
    run(std::span<double, 1>(&phase, 1), {{step}, i});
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
