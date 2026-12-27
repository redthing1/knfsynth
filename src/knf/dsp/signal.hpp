#pragma once

#include "knf/patch/catalog.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <numbers>

namespace knf::signal {

inline constexpr double pi = std::numbers::pi;
inline constexpr double tau = 2 * pi;

inline double unit(double x) noexcept {
  return std::clamp(x, 0., 1.);
}

inline double fraction(double x) noexcept {
  return x - std::floor(x);
}

inline double hz(double key) noexcept {
  return 440 * std::exp2((key - 69.) / 12.);
}

inline double gain(double db) noexcept {
  return std::pow(10., db / 20.);
}

inline double factor(double curve) noexcept {
  return std::exp2(-curve * .045);
}

inline double bend(double t, double k) noexcept {
  t = unit(t);
  return t / (t + k * (1. - t));
}

inline double touch(double velocity, double curve, double floor_percent) noexcept {
  const double minimum = floor_percent * .01;
  return minimum + (1 - minimum) * bend(velocity, factor(curve));
}

// finish the table before audio starts.
struct sine_table {
  std::array<float, 4097> samples{};
  sine_table() noexcept;

  double operator()(double cycles) const noexcept {
    const double p = fraction(cycles) * 4096;
    if (!(p >= 0 && p < 4096)) {
      return 0; // tiny negative cycles can round up to 1
    }
    const auto i = static_cast<unsigned>(p);
    const double a = samples[i];
    return a + (p - i) * (samples[i + 1] - a);
  }
};

extern const sine_table sine;

inline double gate_length(
    double length, bool at_release, double held, double onset, double duration = 1.
) noexcept {
  if (length > 0) {
    return onset + length * duration;
  }
  return at_release ? onset + 115. * duration : held;
}

struct envelope {
  const control_values& settings;
  double gate, decay, release;

  envelope(const control_values& values, double gate_ms) noexcept
      : settings(values), gate(gate_ms), decay(factor(values.curve())),
        release(factor(std::min(-8., values.curve()))) {}

  bool sustaining(double first_ms, double last_ms) const noexcept {
    return first_ms - settings.wait() >= settings.a() + settings.d() && last_ms <= gate;
  }

  double operator()(double ms) const noexcept {
    const double elapsed = std::min(ms, gate) - settings.wait();
    if (elapsed <= 0 || ms >= gate + settings.r()) {
      return 0;
    }

    // a release during attack starts at the level reached at key-up.
    const double sustain = settings.s() * .01;
    double level = sustain;
    if (elapsed < settings.a()) {
      level = elapsed / settings.a();
    } else if (elapsed < settings.a() + settings.d()) {
      const double progress = (elapsed - settings.a()) / settings.d();
      level += (1 - sustain) * bend(1 - progress, decay);
    }

    if (ms > gate) {
      const double progress = (ms - gate) / settings.r();
      level *= bend(1 - progress, release);
    }
    return level;
  }
};

inline double modulate(const port_info& port, double base, double amount) noexcept {
  const double value = port.logarithmic ? base * std::exp2(amount / 12) : base + amount;
  return std::clamp(value, port.minimum, port.maximum);
}

// the [7/6] Padé approximant agrees with tanh to 2e-12 on the unit interval.
// use the full transfer function outside that range.
inline double saturation(double x) noexcept {
  if (std::abs(x) > 1) {
    return std::tanh(x);
  }
  const double t = x * x;
  const double numerator = 135135 + t * (17325 + t * (378 + t));
  const double denominator = 135135 + t * (62370 + t * (3150 + t * 28));
  return x * numerator / denominator;
}

inline double protect(double x) noexcept {
  const double v = std::abs(x);
  return v <= .72 ? x : std::copysign(.72 + .2 * saturation((v - .72) * 5), x);
}

double dice(std::uint32_t seed) noexcept;
double lfo(const control_values& m, double phase) noexcept;
double map_value(const control_values&, double x) noexcept;
double response(const control_values& m, double x, double via, bool bipolar) noexcept;
double zone(const control_values& m, int key, int velocity) noexcept;
double scan_position(const control_values& m, double cycles) noexcept;
} // namespace knf::signal
