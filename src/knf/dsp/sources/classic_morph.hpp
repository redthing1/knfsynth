#pragma once

#include "knf/dsp/sources/edges.hpp"
#include "knf/dsp/sources/slice.hpp"

#include <cmath>

namespace knf::dsp {

// alignment rotates both neighbouring waves. their edge filters need
// the speed of that rotation as well as the pitch of the oscillator.
struct classic_morph {
  ramp shape, warp;
  double rotation_bound;

  classic_morph(ramp wave, ramp width) noexcept : shape(wave), warp(width) {
    // at most 3/4 turn per stop and 1/2 turn per unit width.
    rotation_bound = .75 * std::abs(shape.step) + .5 * std::abs(warp.step);
  }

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
    if (!has_jump(stop) || !slew) {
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

  struct layer {
    ramp rotation;
    crossing corner;
  };

  struct pair {
    layer first, second;
  };

  pair speeds(
      unsigned lower, double step, unsigned start, unsigned last, bool modulated
  ) const noexcept {
    // keep the taper steady while the sweep fits inside its transition band.
    pair result{};
    auto& [first, second] = result;
    const double margin = step * (1 - edge_bandwidth);
    if (rotation_bound > margin) {
      const auto amount =
          rotation_bound >= 2 * margin ? 1.0 : signal::smoothstep(rotation_bound / margin - 1);

      // differentiate the phase offset turn * mix. when both controls
      // move the two speeds have the same slope but different origins.
      const auto turn = rotation(lower, warp);
      const double offset = shape.start - lower;
      const double drift = turn.start * shape.step + offset * turn.step;

      const double slope = 2 * amount * turn.step * shape.step;
      first.rotation = {amount * drift, slope};
      second.rotation = {amount * (drift - turn.step), slope};

      if (!modulated) {
        const double slew = amount * shape.step;
        first.corner = crossing_at(lower, start, last, -slew);
        second.corner = crossing_at(lower + 1, start, last, slew);
      }
    }
    return result;
  }
};

} // namespace knf::dsp
