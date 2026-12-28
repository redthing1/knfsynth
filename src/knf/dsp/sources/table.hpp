#pragma once

#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/slice.hpp"
#include "knf/patch/material.hpp"

namespace knf::dsp {

class table_scan {
  const wavetable& waves;
  const wavetable::band* band;
  double blend;
  ramp position, warp;
  wavetable::interval segment;

  // symmetric pairs of the eight-point lagrange interpolant. the centre
  // lies halfway between samples zero and one.
  static double interpolate(const float* samples, double t) noexcept {
    const double x = t - .5;
    const double square = x * x;
    const double a = square - .25;
    const double b = square - 2.25;
    const double c = square - 6.25;
    const double d = square - 12.25;
    const auto pair = [&](int i) {
      const double low = samples[-i], high = samples[1 + i];
      return (i + .5) * (low + high) + x * (high - low);
    };
    return c * d * (a * pair(1) / 240 - b * pair(0) / 144) +
           a * b * (c * pair(3) / 5040 - d * pair(2) / 720);
  }

  double read(double phase, const float* frame) const noexcept {
    const auto sample = [&](const wavetable::band& level) {
      const double x = phase * level.length;
      const auto i = unsigned(x);
      const auto* at = frame + level.offset + (i & (level.length - 1));
      return interpolate(at, x - i);
    };

    const double a = sample(*band);
    return blend ? a + blend * (sample(band[-1]) - a) : a;
  }

public:
  table_scan(
      module_view model, const render_slice& slice, double step, double& cursor, double& bend
  ) noexcept
      : waves(drawing_as<wavetable>(model.drawing)) {
    const auto& m = model.values;
    const double seek = m.seek() * .01;
    // taper the extra harmonics of phase distortion near the top octave.
    const double headroom = signal::unit((.16 - step) / .12);
    const double amount = m.warp() * .0098 * headroom * headroom;
    if (cursor < 0) {
      cursor = seek;
      bend = amount;
    }
    position = slice.ramp_to(cursor, seek);
    segment = waves.at(position.start);
    warp = slice.ramp_to(bend, amount);

    // cross into the next narrower band before its predecessor aliases.
    // base this choice on the control target, independent of host block size.
    const double depth = std::abs(amount);
    const double allowed = .475 / std::max(step, .0001);
    // leave room above the last partial for the sidebands introduced by warp.
    const double modulation = allowed * depth / (1 + depth);
    const double sidebands =
        std::min(1., 120 * modulation) + 2.5 * std::sqrt(modulation / (1 + .12 * modulation));
    const double harmonics = (allowed - sidebands) / (1 + depth);
    const auto levels = wavetable::bands();
    band = &levels.back();
    while (band != levels.data() && band->harmonics > harmonics) {
      --band;
    }
    blend = band == levels.data() ? 0 : signal::unit(1 - 5 * (harmonics / band->harmonics - 1));
  }

  double operator()(double phase, unsigned i) noexcept {
    const double distortion = warp(i);
    double weight = 1;
    if (distortion) {
      // weight by the rate of phase travel so an asymmetric cycle
      // still has zero mean after the bend.
      weight = 1 + distortion * signal::sine(phase + .25);
      phase += distortion * signal::sine(phase) / signal::tau;
    }

    const double x = signal::unit(position(i));
    if (x < segment.start || x > segment.end) {
      segment = waves.at(x);
    }
    const double a = read(phase, segment.first);
    if (!segment.second || x == segment.start) {
      return weight * a;
    }
    const double mix = (x - segment.start) / (segment.end - segment.start);
    return weight * (a + mix * (read(phase, segment.second) - a));
  }
};

} // namespace knf::dsp
