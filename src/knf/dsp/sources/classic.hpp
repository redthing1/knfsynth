#pragma once

#include "knf/dsp/sources/curved.hpp"
#include "knf/dsp/sources/slice.hpp"

#include <array>
#include <cstddef>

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
  template <std::size_t n>
  std::array<double, n> tone(
      unsigned stop,
      const std::array<double, n>& phase,
      const std::array<double, n>& step,
      double w
  ) const noexcept {
    if (stop == 0) {
      return bent_sine(phase, step, w);
    }
    if (stop == 4) {
      return folded(phase, step, w);
    }

    std::array<double, n> value;
    if (stop == 3) {
      for (unsigned i = 0; i < n; ++i) {
        const double p = phase[i];
        const double square = (p < w ? 2. : 0.) - 2 * w;
        value[i] = square + edges.periodic(p, step[i], 2) +
                   edges.periodic(signal::fraction(p - w), std::abs(step[i] - warp.step), -2);
      }
      return value;
    }

    const bool triangle = stop == 1;
    const double bend = triangle ? 1 : .5 - w;
    const double jump = triangle ? 0 : -2;
    const double slope = 2 * bend / (w * (1 - w));
    for (unsigned i = 0; i < n; ++i) {
      const double p = phase[i];
      const double saw = triangle ? 0 : 2 * p - 1;
      if (!bend) {
        value[i] = saw + edges.periodic(p, step[i], jump);
        continue;
      }
      const double peak = p < w ? 2 * p / w - 1 : 2 * (1 - p) / (1 - w) - 1;
      value[i] =
          saw + bend * peak + edges.periodic(p, step[i], jump, slope) +
          edges.periodic(signal::fraction(p - w), std::abs(step[i] - warp.step), 0, -slope);
    }
    return value;
  }

public:
  classic_wave(ramp shape, ramp warp) noexcept : shape(shape), warp(warp) {}

  // shape and skew move together for the two phases. each still has
  // its own edge correction and harmonic limit.
  template <std::size_t n>
  std::array<double, n> operator()(
      const std::array<double, n>& phase, const std::array<double, n>& step, unsigned i
  ) const noexcept {
    const double position = std::clamp(shape(i), 0., 4.);
    const auto lower = unsigned(position);
    const double blend = position - lower;
    const double w = warp(i);
    if (!blend) {
      return tone(lower, phase, step, w);
    }

    const double turn = rotation(lower, w);
    std::array<double, n> first, second;
    for (unsigned k = 0; k < n; ++k) {
      first[k] = signal::fraction(phase[k] + turn * blend);
      second[k] = signal::fraction(phase[k] + turn * (blend - 1));
    }

    auto a = tone(lower, first, step, w);
    const auto b = tone(lower + 1, second, step, w);
    for (unsigned k = 0; k < n; ++k) {
      a[k] += (b[k] - a[k]) * blend;
    }
    return a;
  }

  double operator()(double phase, double step, unsigned i) const noexcept {
    return (*this)(std::array{phase}, std::array{step}, i)[0];
  }
};

// use the same blend for ordinary samples and for the change at reset.
struct classic_voice {
  classic_wave wave;
  double step, side_rate, spread, sub;

  double mix(double main, double low, double side) const noexcept {
    if (sub > 0) {
      main += (low * 1.18 - main * .36) * sub * .01;
    }
    if (spread > 0) {
      main += spread * .5 * (side - main);
    }
    return main;
  }

  double sample(
      double phase, double side, double bass, double rate, unsigned i
  ) const noexcept {
    const double low = sub > 0 ? signal::sine(bass) : 0;
    if (spread > 0) {
      const auto [main, detuned] =
          wave(std::array{phase, signal::fraction(side)}, std::array{rate, side_rate}, i);
      return mix(main, low, detuned);
    }
    return mix(wave(phase, rate, i), low, 0);
  }
};

} // namespace knf::dsp
