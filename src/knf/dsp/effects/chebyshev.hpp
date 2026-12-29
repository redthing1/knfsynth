#pragma once

#include "knf/dsp/effects/state_variable.hpp"
#include "knf/dsp/signal.hpp"

namespace knf::dsp {

struct chebyshev {
  using terms = std::array<double, std::size(drive_harmonics)>;

  static double scale(const control_values& m) noexcept {
    // a full-scale sine has the same rms as the mix when the signed
    // weights have unit length. leave quieter blends at their given level.
    double power = 0;
    for (const auto key : drive_harmonics) {
      power += m[key] * m[key];
    }
    return power > 10000 ? 100 / std::sqrt(power) : 1;
  }

  static constexpr double damping = std::numbers::sqrt2;

  static state_variable_stage blocker(double rate) noexcept {
    return {rate ? std::tan(signal::pi * 28 / rate) : 0, damping};
  }

  struct controls {
    double gain{};
    terms weights{};

    bool operator==(const controls&) const = default;

    void shape(const control_values& m) noexcept {
      const double level = .01 * scale(m);
      terms levels;
      for (unsigned i = 0; i < levels.size(); ++i) {
        levels[i] = level * m[drive_harmonics[i]];
      }

      // expand T1…T8 into powers once per control tick. omitting Tn(0)
      // keeps silence at zero even on the first sample of a new note.
      const auto [a, b, c, d, e, f, g, h] = levels;
      weights = {
          a - 3 * c + 5 * e - 7 * g,
          2 * b - 8 * d + 18 * f - 32 * h,
          4 * c - 20 * e + 56 * g,
          8 * d - 48 * f + 160 * h,
          16 * e - 112 * g,
          32 * f - 256 * h,
          64 * g,
          128 * h
      };
    }

    void approach(const controls& target, double amount) noexcept {
      signal::smooth(gain, target.gain, amount);
      for (unsigned i = 0; i < weights.size(); ++i) {
        signal::smooth(weights[i], target.weights[i], amount);
      }
    }
  };

  controls current;
  std::array<state_variable_memory, std::size(drive_harmonics) / 2> bias{};

  // average xⁿ along a straight segment from a to b with weight 2(1−t).
  // the recurrence cancels the divided differences analytically, including
  // short segments near the turning points of a sine.
  static terms triangle(double a, double b) noexcept {
    terms result;
    double power = 1;
    double sum = 1;
    for (unsigned i = 0; i < result.size(); ++i) {
      const double n = i + 2;
      power *= a;
      sum = b * sum + n * power;
      result[i] = sum * (2 / (n * (n + 1)));
    }
    return result;
  }

  static terms segment(double x, double y) noexcept {
    const double a = std::clamp(x, -1., 1.);
    const double b = std::clamp(y, -1., 1.);

    // never extrapolate a Chebyshev polynomial outside the unit interval.
    // a clipped chord has two possible plateaus and a trapezoid between.
    terms result;
    if (a == b) {
      double power = 1;
      for (auto& value : result) {
        power *= a;
        value = power;
      }
      return result;
    }

    const double inverse = 1 / (y - x);
    const double start = (a - x) * inverse;
    const double end = (y - b) * inverse;
    const double width = (b - a) * inverse;
    const auto down = triangle(a, b);
    const auto up = triangle(b, a);
    double first = start * (2 - start);
    double last = end * end;
    for (unsigned i = 0; i < result.size(); ++i) {
      first *= a;
      last *= b;
      result[i] = first + last + width * ((1 - start) * down[i] + end * up[i]);
    }
    return result;
  }

  double apply(signal::sample_curve p, const state_variable_stage& dc) noexcept {
    // fit chords through the actual centre and both half steps, then
    // integrate their powers under a centred triangular antialias filter.
    const double x = current.gain * p.value;
    const double mid = x - .5 * current.gain * p.curvature;
    const double reach = current.gain * p.slope;
    const bool inside = std::abs(x) <= 1 && std::abs(mid) + std::abs(reach) <= 1;
    const auto left = inside ? triangle(x, mid - reach) : segment(x, mid - reach);
    const auto right = inside ? triangle(x, mid + reach) : segment(x, mid + reach);

    double output = 0;
    // centre the even powers before weighting. a moving harmonic
    // level cannot modulate a stored dc offset back into the signal.
    for (unsigned i = 0; i < bias.size(); ++i) {
      const double odd = .5 * (left[2 * i] + right[2 * i]);
      const double even = .5 * (left[2 * i + 1] + right[2 * i + 1]);
      const auto [band, low] = dc.advance(even, bias[i]);
      const double high = even - low - damping * band;
      output += current.weights[2 * i] * odd + current.weights[2 * i + 1] * high;
    }
    return output;
  }

  void reference(double peak) noexcept {
    // match the mean for a reference sine. integrate only its curved
    // portion, accounting for the clipped portion exactly at high drive.
    if (peak <= 0) {
      return;
    }
    constexpr unsigned count = 64;
    const double level = peak * current.gain;
    const double arc = level > 1 ? std::asin(1 / level) : signal::pi / 2;
    const double fraction = 2 * arc / signal::pi;
    bias.fill({0, 1 - fraction});
    for (unsigned j = 0; j <= count; ++j) {
      const double weight = j == 0 || j == count ? 1 : j % 2 == 0 ? 2 : 4;
      const double x = level * std::sin(arc * j / count);
      double term = weight * fraction / (3 * count);
      for (auto& state : bias) {
        term *= x * x;
        state.second += term;
      }
    }
  }
};

} // namespace knf::dsp
