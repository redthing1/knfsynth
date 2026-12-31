#pragma once

#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/spectrum.hpp"

namespace knf::dsp {

// all partials use the same width and blend. each reads a different
// sequence of random rotations, independent of selection and audibility.
class partial_air {
  struct frame {
    std::uint32_t tick;
    double tone;
    std::array<double, 4> weights;
  };

  std::array<frame, quantum> frames;
  bool enabled;
  double relative_width;

  // cubic b-spline interpolation has a sinc^8 power spectrum.
  // this is the full width at half power in units of the knot rate.
  static constexpr double bandwidth = .455023915469;

  static frame window(std::uint32_t tick, double t, double mix) noexcept {
    const double u = 1 - t;
    const double a = u * u * u, b = 4 - 3 * t * t * (2 - t);
    const double c = 4 - 3 * u * u * (2 - u), d = t * t * t;
    const auto [air, tone] = blend(mix);

    // unit power through the whole fade, including between knots.
    const double level = air / std::sqrt(a * a + b * b + c * c + d * d);
    return {tick, tone, {level * a, level * b, level * c, level * d}};
  }

public:
  static std::array<double, 2> blend(double mix) noexcept {
    return signal::sine.quadrature(.0025 * mix);
  }

  // nominal power profile for the editor, in multiples of the full width.
  static double power(double mix, double offset) noexcept {
    const double x = signal::pi * bandwidth * offset;
    const double sinc = x == 0 ? 1. : std::sin(x) / x;
    const double square = sinc * sinc;
    const double level = blend(mix)[0] * square * square;
    return level * level;
  }

  partial_air(
      partial_source::air_clock& clock, ramp mix, double width, const render_slice& slice
  ) noexcept
      : enabled(mix.start || mix.step), relative_width(width / slice.rate) {
    const double step = relative_width / bandwidth;
    if (enabled) {
      for (unsigned i = 0; i < slice.frames; ++i) {
        const double position = clock.position + step * i;
        const auto tick = std::uint32_t(position);
        frames[i] = window(clock.tick + tick, position - tick, mix(i));
      }
    }

    clock.position += step * slice.frames;
    const auto ticks = std::uint32_t(clock.position);
    clock.position -= ticks;
    clock.tick += ticks;
  }

  bool active() const noexcept {
    return enabled;
  }

  auto band(unsigned index, unsigned first, double frequency) const noexcept {
    // fade wide skirts before their upper edge can fold over Nyquist.
    const double room = signal::unit((.5 - frequency) / relative_width - .6);
    const auto start = frames[first].tick;
    const auto rotation = [index](std::uint32_t tick) {
      const auto phase = signal::dice(tick + index * 0x85ebca6bu);
      const auto [s, c] = signal::sine.quadrature(phase);
      return coefficient{c, s};
    };
    std::array<coefficient, 4> points;
    for (unsigned k = 0; k < points.size(); ++k) {
      points[k] = rotation(start + k);
    }
    return [this, rotation, tick = start, points, room](unsigned i, coefficient z) mutable {
      const auto& frame = frames[i];
      if (tick != frame.tick) {
        tick = frame.tick;
        points = {points[1], points[2], points[3], rotation(tick + 3)};
      }
      double real = 0, imag = 0;
      for (unsigned k = 0; k < points.size(); ++k) {
        real += points[k].real * frame.weights[k];
        imag += points[k].imag * frame.weights[k];
      }
      real = frame.tone + room * real;
      imag *= room;
      return coefficient{z.real * real - z.imag * imag, z.real * imag + z.imag * real};
    };
  }
};

} // namespace knf::dsp
