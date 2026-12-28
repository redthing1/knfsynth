#pragma once

#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/slice.hpp"
#include "knf/patch/material.hpp"

namespace knf::dsp {

// a fractional delay of t reads between samples 3 and 4. prepare
// the eight lagrange weights once and share them between both frames.
class cycle_kernel {
  static constexpr unsigned steps = 512;
  static constexpr int radius = wavetable::guard;
  static constexpr int size = 2 * radius;
  using taps = std::array<float, size>;
  inline static const auto kernels = [] {
    std::array<taps, steps + 1> result{};
    for (unsigned row = 0; row <= steps; ++row) {
      const double x = radius - 1 + double(row) / steps;
      for (int i = 0; i < size; ++i) {
        double weight = 1;
        for (int j = 0; j < size; ++j) {
          if (i != j) {
            weight *= (x - j) / (i - j);
          }
        }
        result[row][i] = float(weight);
      }
    }
    return result;
  }();

  taps weights;

public:
  explicit cycle_kernel(double t) noexcept {
    const double x = t * steps;
    const auto k = unsigned(x);
    const float mix = float(x - k);
    for (unsigned i = 0; i < weights.size(); ++i) {
      const float a = kernels[k][i];
      weights[i] = a + (kernels[k + 1][i] - a) * mix;
    }
  }

  double operator()(const float* samples) const noexcept {
    // independent pairs vectorize without changing summation order.
    static_assert(radius == 4);
    std::array<float, radius> pair;
    for (unsigned i = 0; i < pair.size(); ++i) {
      pair[i] = weights[i] * samples[i] + weights[i + radius] * samples[i + radius];
    }
    return double(pair[0] + pair[2]) + (pair[1] + pair[3]);
  }
};

class table_scan {
  const wavetable& waves;
  const wavetable::band* band;
  double blend;
  ramp position, warp;
  wavetable::interval segment;

  double read(double phase, double mix) const noexcept {
    const auto sample = [&](const wavetable::band& level) {
      const double x = phase * level.length;
      const auto i = unsigned(x);
      const auto offset = level.offset + (i & (level.length - 1)) - (wavetable::guard - 1);
      const cycle_kernel filter(x - i);
      const double a = filter(segment.first + offset);
      return mix ? a + mix * (filter(segment.second + offset) - a) : a;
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
      const auto [sine, cosine] = signal::sine.quadrature(phase);
      weight = 1 + distortion * cosine;
      phase += distortion * sine * (1. / signal::tau);
    }

    const double x = signal::unit(position(i));
    if (x < segment.start || x > segment.end) {
      segment = waves.at(x);
    }
    const double mix = segment.second ? (x - segment.start) / (segment.end - segment.start) : 0;
    return weight * read(phase, mix);
  }
};

} // namespace knf::dsp
