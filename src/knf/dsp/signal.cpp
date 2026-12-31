#include "knf/dsp/signal.hpp"

namespace knf::signal {

sine_table::sine_table() noexcept {
  for (unsigned i = 0; i <= period; ++i) {
    samples[i] = static_cast<float>(std::sin(tau * i / period));
  }
}

const sine_table sine;

double dice(std::uint32_t seed) noexcept {
  auto n = (seed ^ 0x6831de43u) * 0x9e3779b1u;
  n = (n ^ (n >> 16)) * 0x21f0aaadu;
  return double(n ^ (n >> 15)) / 4294967296.;
}

double lfo(const control_values& m, double phase) noexcept {
  const double p = phase + m.phase() * .01;
  const double t = bend(fraction(p), factor(m.bend() * .55));
  switch (lfo_shape(m.type())) {
  case lfo_shape::triangle:
    return 1 - std::abs(4 * t - 2);
  case lfo_shape::ramp:
    return 2 * t - 1;
  case lfo_shape::square:
    return t < .5 ? 1 : -1;
  case lfo_shape::random:
  case lfo_shape::drift: {
    // both shapes visit the same values, including before the downbeat.
    // seed zero preserves the original random sequence.
    const auto seed = 831u + std::uint32_t(m.seed()) * 0x9e3779b1u;
    const auto i = seed + std::uint32_t(std::int64_t(std::floor(p)));
    const auto a = 2 * dice(i) - 1;
    if (lfo_shape(m.type()) == lfo_shape::random) {
      return a;
    }
    const auto b = 2 * dice(i + 1) - 1;
    return a + smoothstep(t) * (b - a);
  }
  default:
    return sine(t);
  }
}

double map_value(const control_values& m, double x) noexcept {
  // crossed handles invert the map. coincident handles give a clean threshold.
  if (m.start() == m.end()) {
    return x >= m.start() ? 1 : 0;
  }
  const double position = unit((x - m.start()) / (m.end() - m.start()));
  return m.curve() ? bend(position, factor(m.curve())) : position;
}

double combine(const control_values& m) noexcept {
  const double a = m.left() * .01;
  const double b = m.right() * .01;
  switch (operation(unsigned(m.operation()))) {
  case operation::add:
    return std::clamp(a + b, -1., 1.);
  case operation::multiply:
    return a * b;
  case operation::subtract:
    return std::clamp(a - b, -1., 1.);
  case operation::lower:
    return std::min(a, b);
  case operation::higher:
    return std::max(a, b);
  case operation::blend:
    return std::lerp(a, b, m.mix() * .01);
  }
  return 0;
}

double response(const control_values& m, double x, double via, bool bipolar) noexcept {
  const auto mode = unsigned(m.scale());
  if (mode & route_modes::reverse) {
    x = bipolar ? -x : 1 - x;
  }
  if (mode & route_modes::convert) {
    x = bipolar ? .5 + .5 * x : 2 * x - 1;
  }
  if (m.curve()) {
    x = std::copysign(bend(std::abs(x), factor(m.curve())), x);
  }
  return x * (1 + (via - 1) * m.via_amount() * .01);
}

namespace {

double range_gain(int value, int first, double low, double high, double fade) noexcept {
  // pads ignore the played key. the editor can also isolate either axis.
  if (value < 0) {
    return 1;
  }
  if (value < low || value > high) {
    return 0;
  }
  if (!fade) {
    return 1;
  }

  const double left = low == first ? 128. : value - low + 1;
  const double right = high == 127 ? 128. : high - value + 1;
  return sine(.25 * unit(std::min(left, right) / (fade + 1)));
}

} // namespace

double zone(const control_values& m, int key, int velocity) noexcept {
  const double pitch = range_gain(key, 0, m.key_low(), m.key_high(), m.key_fade());
  return pitch * range_gain(velocity, 1, m.vel_low(), m.vel_high(), m.fade());
}

double scan_position(const control_values& m, double cycles, double offset) noexcept {
  double x = cycles + offset;
  if (m.clock() == 1) {
    x = fraction(x);
    if (x > 1. - 1e-10) {
      x = 0;
    }
  } else if (m.clock() == 2) {
    x = 1 - std::abs(2 * fraction(x * .5) - 1);
  } else if (m.clock() == 3) {
    x = offset;
  }
  return unit(x);
}
} // namespace knf::signal
