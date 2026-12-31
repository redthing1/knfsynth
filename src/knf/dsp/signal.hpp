#pragma once

#include "knf/math/fractional_index.hpp"
#include "knf/patch/catalog.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <numbers>

namespace knf::signal {

inline constexpr double pi = std::numbers::pi;
inline constexpr double tau = 2 * pi;
inline constexpr double reference_rate = 48000.;

// power and return controls take two milliseconds per unit of gain.
inline constexpr double switch_step(double rate) noexcept {
  return 500. / rate;
}

// the two neighbours are value - curvature ± slope, one step either side.
struct sample_curve {
  double value, slope, curvature;

  static sample_curve through(double left, double centre, double right) noexcept {
    return {centre, .5 * (right - left), centre - .5 * (right + left)};
  }

  // Offset the centre of the two triangle-weighted halves to reproduce
  // a linear signal exactly. Integrate only the area crossing a boundary.
  double centre() const noexcept {
    return value + curvature / 3;
  }

  double corner(double boundary, auto spill) const noexcept {
    const double width = std::abs(slope);
    const double gap = std::abs(centre() - boundary);
    const double bend = centre() >= boundary ? curvature : -curvature;
    return spill(bend + width, gap) + spill(bend - width, gap);
  }

  double clamped(double lower, double upper) const noexcept {
    const double span = std::abs(slope) + std::abs(curvature);
    if (value - span >= lower && value + span <= upper) {
      return value;
    }

    const auto spill = [](double reach, double gap) {
      if (reach <= gap) {
        return 0.;
      }
      const double length = 1 - gap / reach;
      return reach * length * length * length / 6;
    };
    const double clipped = centre() < lower ? lower : centre() >= upper ? upper : value;
    return clipped + corner(lower, spill) - corner(upper, spill);
  }
};

inline double unit(double x) noexcept {
  return std::clamp(x, 0., 1.);
}

inline double key_position(double pitch) noexcept {
  return unit((pitch - limits::key_start) / limits::key_span);
}

inline double smoothstep(double x) noexcept {
  return x * x * (3 - 2 * x);
}

// A lossless junction when reflection² + transmission² = 1. The
// coefficients can change on each sample without creating energy.
inline double scatter(
    double x, double& state, double reflection, double transmission
) noexcept {
  const double y = transmission * state + reflection * x;
  state = transmission * x - reflection * state;
  return y;
}

inline void smooth(double& value, double target, double amount) noexcept {
  value += amount * (target - value);
  if (std::abs(target - value) < 1e-10) {
    value = target;
  }
}

// Attack and release times cover 90% of a step.
inline double response_step(double rate, double ms) noexcept {
  return 1 - std::exp(-1000 * std::numbers::ln10 / rate / ms);
}

inline double fraction(double x) noexcept {
  return x - std::floor(x);
}

inline double key_ratio(double key, double tracking) noexcept {
  return std::exp2((key - 60) * tracking / 1200);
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

// Snap spends more of each semitone on the keys and less between them.
// An interrupted slide can start partway through the first interval.
inline double glide_key(double from, double to, double progress, double snap) noexcept {
  const double span = from - to;
  const double offset = span * (1 - unit(progress));
  if (!snap || std::abs(offset) > std::floor(std::abs(span))) {
    return to + offset;
  }

  const double distance = std::abs(offset);
  const double step = std::floor(distance);
  const double x = distance - step;
  const double travel =
      snap >= 100 ? double(x > .5) : unit((x - .005 * snap) / (1 - .01 * snap));
  return to + std::copysign(step + travel, offset);
}

inline double touch(double velocity, double curve, double floor_percent) noexcept {
  const double minimum = floor_percent * .01;
  return minimum + (1 - minimum) * bend(velocity, factor(curve));
}

// split the velocity response in dB. the part output applies the remainder.
inline double amp_touch(double gain, double output_percent) noexcept {
  if (output_percent == 100 || gain <= 0) {
    return 1;
  }
  if (output_percent == 0) {
    return gain;
  }
  return std::pow(gain, 1 - .01 * output_percent);
}

inline double retained_gain(double velocity, double full_cut) noexcept {
  return velocity >= full_cut ? 0 : smoothstep(1 - velocity / full_cut);
}

// finish the table before audio starts.
struct sine_table {
  static constexpr unsigned period = 4096;
  std::array<float, period + 1> samples{};
  sine_table() noexcept;

  double sample(unsigned i, double t) const noexcept {
    const double a = samples[i];
    return a + t * (samples[i + 1] - a);
  }

  // oscillators keep their own phase in [0, 1]. a tiny negative fraction
  // can round up to one, which is the start of the next cycle.
  double wrapped(double phase) const noexcept {
    const auto [i, t] = split_index(phase * period);
    return sample(i % period, t);
  }

  double operator()(double cycles) const noexcept {
    const double phase = fraction(cycles);
    return phase >= 0 && phase < 1 ? wrapped(phase) : 0;
  }

  template <std::size_t n> struct values {
    std::array<double, n> sine, cosine;
  };

  // the two maps of each phase share one fractional index.
  template <std::size_t n>
  values<n> quadrature(const std::array<double, n>& phase, double multiple) const noexcept {
    const auto points = split_indices(phase, multiple * period);
    values<n> result;
    for (unsigned k = 0; k < n; ++k) {
      const auto [i, t] = points[k];
      result.sine[k] = sample(i % period, t);
      result.cosine[k] = sample((i + period / 4) % period, t);
    }
    return result;
  }

  std::array<double, 2> quadrature(double phase) const noexcept {
    const auto pair = quadrature(std::array{phase}, 1);
    return {pair.sine[0], pair.cosine[0]};
  }
};

extern const sine_table sine;

struct panorama {
  double left, right, width;

  // a source passes through a second pan at the amp. keep its centre at
  // unity so it still hits the next processor at the same level.
  static panorama source(double percent) noexcept;
};

inline panorama pan(double percent) noexcept {
  // fold the sides into the centre as we approach either speaker.
  return {
      sine((100 - percent) * .00125),
      sine((100 + percent) * .00125),
      1 - std::abs(percent) * .01
  };
}

inline panorama panorama::source(double percent) noexcept {
  if (percent == 0) {
    return {1, 1, 1};
  }
  const auto position = pan(percent);
  const auto centre = sine(.125);
  return {position.left / centre, position.right / centre, position.width};
}

inline double rate_hz(const control_values& m, double bpm) noexcept {
  return m.sync() && bpm > 0 ? m.rate() * bpm / catalog::reference_bpm : m.rate();
}

inline double time_ms(const control_values& m, double bpm) noexcept {
  return m.sync() && bpm > 0 ? m.time() * catalog::reference_bpm / bpm : m.time();
}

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
  double gate, attack, ease, decay, release;

  envelope(const control_values& values, double gate_ms) noexcept
      : settings(values), gate(gate_ms),
        attack(values.attack_bend() ? factor(values.attack_bend()) : 1),
        ease(values.ease() * .01), decay(factor(values.curve())),
        release(factor(values.release_bend())) {}

  double operator()(double ms) const noexcept {
    return ms < gate ? held(ms) : releasing(ms, held(gate));
  }

  void segment(double first, double last, const auto& apply) const noexcept {
    if (first >= gate) {
      // a key released during attack or decay keeps that level as its starting point.
      const double start = held(gate);
      apply([&](double ms) { return releasing(ms, start); });
    } else if (last <= gate && first - settings.wait() >= settings.a() + settings.d()) {
      const double level = held(first);
      apply([&](double) { return level; });
    } else {
      apply(*this);
    }
  }

private:
  double held(double ms) const noexcept {
    const double elapsed = ms - settings.wait();
    if (elapsed <= 0) {
      return 0;
    }

    const double sustain = settings.s() * .01;
    double level = sustain;
    if (elapsed < settings.a()) {
      const double progress = elapsed / settings.a();
      const double rise = attack == 1 ? progress : bend(progress, attack);
      return rise + ease * (smoothstep(rise) - rise);
    } else if (elapsed < settings.a() + settings.d()) {
      const double progress = (elapsed - settings.a()) / settings.d();
      level += (1 - sustain) * bend(1 - progress, decay);
    }

    return level;
  }

  double releasing(double ms, double start) const noexcept {
    if (ms >= gate + settings.r()) {
      return 0;
    }
    const double progress = (ms - gate) / settings.r();
    return start * bend(1 - progress, release);
  }
};

inline double modulate(const port_info& port, double base, double amount) noexcept {
  const double value = port.logarithmic ? base * std::exp2(amount / 12) : base + amount;
  return std::clamp(value, port.minimum, port.maximum);
}

// the [7/6] Padé approximant agrees with tanh to 2e-12 on the unit interval.
inline auto tanh_fraction(double x) noexcept {
  const double t = x * x;
  const double numerator = 135135 + t * (17325 + t * (378 + t));
  const double denominator = 135135 + t * (62370 + t * (3150 + t * 28));
  return std::array{x * numerator, denominator};
}

inline double saturation(double x) noexcept {
  if (std::abs(x) > 1) {
    return std::tanh(x);
  }
  const auto [n, d] = tanh_fraction(x);
  return n / d;
}

inline double protect(double x) noexcept {
  const double v = std::abs(x);
  return v <= .72 ? x : std::copysign(.72 + .2 * saturation((v - .72) * 5), x);
}

double dice(std::uint32_t seed) noexcept;
double lfo(const control_values& m, double phase) noexcept;
double map_value(const control_values&, double x) noexcept;
double combine(const control_values&) noexcept;

double response(const control_values& m, double x, double via, bool bipolar) noexcept;
double zone(const control_values& m, int key, int velocity) noexcept;
double scan_position(const control_values& m, double cycles, double offset) noexcept;

inline double scan_position(const control_values& m, double cycles) noexcept {
  return scan_position(m, cycles, m.seek() * .01);
}
} // namespace knf::signal
