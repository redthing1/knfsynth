#pragma once

#include "knf/dsp/sources/sub.hpp"
#include "knf/patch/module.hpp"

#include <algorithm>

namespace knf::dsp {

struct classic_position {
  static constexpr double width_step = .0093;
  double wave{}, width{};

  static constexpr double width_at(double warp) noexcept {
    return .5 + width_step * (warp - 50);
  }

  static classic_position at(const control_values& m, double lane = 0) noexcept {
    const double wave = std::clamp(m.shape() + lane * m.wave_span(), 0., 4.);
    const double warp = std::clamp(m.skew() + lane * m.warp_span(), 0., 100.);
    return {wave, width_at(warp)};
  }
};

struct classic_state {
  double shape{}, warp{}, pulse_mix{}, duty{}, charge{}, sub{}, sub_wave{}, pulse_phase{};
  bool spread{};
};

enum class classic_output { mix, divided, pulse };

struct classic_ramps {
  ramp shape{}, warp{.5}, pulse_mix{}, duty{.5}, charge{};
  divided_wave sub{};
  ramp pulse_phase{};
  bool pulse_only{};

  bool sine_only() const noexcept {
    return !shape.start && !shape.step && warp.start == .5 && !warp.step && !pulse_mix.start &&
           !pulse_mix.step;
  }
};

class classic_stack {
  const control_values& m;
  const render_slice& slice;
  bool was_spread;

public:
  classic_ramps common;
  bool shared;

  classic_stack(
      const control_values& model, const render_slice& time, classic_state& state, bool first
  ) noexcept
      : m(model), slice(time), was_spread(state.spread) {
    const auto follow = [&](double& value, double target) {
      if (first) {
        value = target;
      }
      return slice.ramp_to(value, target);
    };
    const auto centre = classic_position::at(m);
    common = {
        follow(state.shape, centre.wave),
        follow(state.warp, centre.width),
        follow(state.pulse_mix, m.pulse_mix() * .01),
        follow(state.duty, m.duty() * .01),
        follow(state.charge, m.charge() * .01),
        {follow(state.sub, m.sub()), follow(state.sub_wave, m.sub_wave())},
        slice.turn_to(state.pulse_phase, m.pulse_phase() / 360, first)
    };
    state.spread =
        (m.unison() > 1 && (m.wave_span() || m.warp_span())) || (was_spread && slice.remaining);
    shared = !was_spread && !state.spread;
  }

  // keep each member's actual clock, but skip the main wave and its spread.
  void listen(classic_output output) noexcept {
    if (output == classic_output::mix) {
      return;
    }
    shared = true;
    if (output == classic_output::divided) {
      common.sub.isolated = true;
    } else {
      common = {
          .pulse_mix = {1},
          .duty = common.duty,
          .charge = common.charge,
          .pulse_phase = common.pulse_phase,
          .pulse_only = true
      };
    }
  }

  // clamp each destination before the ramp. when the span closes, finish
  // the individual movements before sharing one cycle again.
  classic_ramps member(classic_position& from, double lane, bool first) const noexcept {
    const auto to = classic_position::at(m, lane);
    if (first) {
      from = to;
    } else if (!was_spread) {
      from = {common.shape.start, common.warp.start};
    }
    auto ramps = common;
    ramps.shape = slice.ramp_to(from.wave, to.wave);
    ramps.warp = slice.ramp_to(from.width, to.width);
    return ramps;
  }
};

} // namespace knf::dsp
