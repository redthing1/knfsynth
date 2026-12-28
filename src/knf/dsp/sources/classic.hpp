#pragma once

#include "knf/dsp/sources/curved.hpp"
#include "knf/dsp/sources/slice.hpp"

namespace knf::dsp {

class classic_wave {
  inline static const curved_wave<false> bent_sine{};
  inline static const curved_wave<true> folded{};
  ramp shape, warp;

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

  // a dc term here would detune a downstream fm carrier and change
  // the bias of a driven filter as the edges move.
  double tone(unsigned stop, double p, double step, double w) const noexcept {
    switch (stop) {
    case 0:
      return bent_sine(p, step, w);
    case 4:
      return folded(p, step, w);
    case 3: {
      const double square = (p < w ? 2. : 0.) - 2 * w;
      return square + edges.periodic(p, step, 2) +
             edges.periodic(signal::fraction(p - w), std::abs(step - warp.step), -2);
    }
    default: {
      const bool triangle = stop == 1;
      const double bend = triangle ? 1 : .5 - w;
      const double jump = triangle ? 0 : -2;
      const double slope = 2 * bend / (w * (1 - w));
      const double saw = triangle ? 0 : 2 * p - 1;
      const double peak = p < w ? 2 * p / w - 1 : 2 * (1 - p) / (1 - w) - 1;
      return saw + bend * peak + edges.periodic(p, step, jump, slope) +
             edges.periodic(signal::fraction(p - w), std::abs(step - warp.step), 0, -slope);
    }
    }
  }

public:
  classic_wave(ramp shape, ramp warp) noexcept : shape(shape), warp(warp) {}

  double operator()(double phase, double step, unsigned i) const noexcept {
    const double position = std::clamp(shape(i), 0., 4.);
    const auto lower = unsigned(position);
    const double blend = position - lower;
    const double w = warp(i);
    if (!blend) {
      return tone(lower, phase, step, w);
    }

    const double turn = rotation(lower, w);
    const double first = signal::fraction(phase + turn * blend);
    const double second = signal::fraction(phase + turn * (blend - 1));
    const double a = tone(lower, first, step, w);
    const double b = tone(lower + 1, second, step, w);
    return a + (b - a) * blend;
  }
};

// use the same blend for ordinary samples and for the change at reset.
struct classic_voice {
  classic_wave wave;
  double step, side_rate, spread, sub;

  double mix(double main, const auto& low, const auto& side) const noexcept {
    if (sub > 0) {
      main += (low() * 1.18 - main * .36) * sub * .01;
    }
    if (spread > 0) {
      main += spread * .5 * (side() - main);
    }
    return main;
  }

  double sample(
      double phase, double side, double bass, double rate, unsigned i
  ) const noexcept {
    return mix(
        wave(phase, rate, i),
        [&] { return signal::sine(bass); },
        [&] { return wave(signal::fraction(side), side_rate, i); }
    );
  }
};

} // namespace knf::dsp
