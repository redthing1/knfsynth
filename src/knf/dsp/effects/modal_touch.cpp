#include "knf/dsp/effects/modal_touch.hpp"
#include "knf/dsp/signal.hpp"

#include <algorithm>
#include <array>
#include <cmath>

namespace knf::dsp {
namespace {

// each radial mode is J_order(root * radius) along one antinode.
// tabulate once at compile time, away from the audio thread.
constexpr unsigned intervals = 192;

struct radial_mode {
  double root;
  std::array<float, intervals + 1> level;
};

consteval double bessel(unsigned order, double x) {
  const double half = x / 2;
  double term = 1;
  for (unsigned i = 1; i <= order; ++i) {
    term *= half / i;
  }
  double sum = term;
  for (unsigned i = 1; i <= 22; ++i) {
    term *= -half * half / (i * (i + order));
    sum += term;
  }
  return sum;
}

consteval radial_mode radial(unsigned order, double root) {
  radial_mode table{root, {}};
  double peak = 0;
  for (unsigned i = 0; i < intervals; ++i) {
    const double value = bessel(order, root * i / intervals);
    table.level[i] = float(value);
    peak = std::max(peak, std::max(value, -value));
  }
  for (auto& sample : table.level) {
    sample = float(sample / peak);
  }
  return table;
}

constexpr radial_mode membrane[]{
    radial(0, 2.404825558),
    radial(1, 3.831705970),
    radial(2, 5.135622302),
    radial(0, 5.520078110),
    radial(3, 6.380161896),
    radial(1, 7.015586670),
    radial(4, 7.588342435),
    radial(2, 8.417244140)
};

double radial_level(const radial_mode& mode, double radius) noexcept {
  const double at = radius * intervals;
  const auto i = std::min(unsigned(at), intervals - 1);
  const auto& samples = mode.level;
  return samples[i] + (at - i) * (double(samples[i + 1]) - samples[i]);
}

struct displacement {
  double level, wave_number;
};

displacement at_point(surface shape, unsigned i, double position) noexcept {
  if (shape == surface::drum) {
    return {radial_level(membrane[i], position), membrane[i].root};
  }

  // half-waves along the long axis of a plate and around half the bell.
  constexpr unsigned plate[]{1, 2, 3, 1, 2, 4, 3, 4};
  constexpr unsigned bell[]{2, 2, 3, 3, 4, 5, 6, 7};
  const bool rim = shape == surface::bell;
  const unsigned n = rim ? bell[i] : shape == surface::plate ? plate[i] : i + 1;
  const double wave = signal::sine(.5 * n * position + (rim ? .25 : 0.));
  return {wave, signal::pi * n};
}

displacement harmonic(unsigned i, double position) noexcept {
  const double wave = signal::sine(.005 * (i + 1) * (1 + position * .98));
  return {.12 + .88 * std::abs(wave), signal::pi * (i + 1)};
}

double membrane_weight(unsigned i, double middle, double half) noexcept {
  const auto& mode = membrane[i];
  // integrate squared displacement across the finger with a six-point Gauss rule.
  const auto power = [&](double x) {
    const double wave = radial_level(mode, x);
    return wave * wave;
  };
  const auto both = [&](double x) {
    return power(middle + half * x) + power(middle - half * x);
  };
  return .2339569672863455 * both(.2386191860831969) +
         .1803807865240693 * both(.6612093864662645) +
         .0856622461895852 * both(.9324695142031521);
}

double loss_rate(double pressure) noexcept {
  return 480 * pressure * pressure * pressure;
}

} // namespace

double contact_weight(surface shape, unsigned i, double position, double width) noexcept {
  if (width < 1.e-8) {
    const double wave = at_point(shape, i, position).level;
    return wave * wave;
  }
  // a bell repeats its displacement power after a half turn.
  const bool rim = shape == surface::bell;
  const double left = rim ? position - width / 2 : std::max(0., position - width / 2);
  const double right = rim ? position + width / 2 : std::min(1., position + width / 2);
  const double middle = (left + right) * .5;
  if (shape == surface::drum) {
    const double half = (right - left) * .5;
    if (half <= .25) {
      return membrane_weight(i, middle, half);
    }
    return .5 * (membrane_weight(i, middle - .5 * half, .5 * half) +
                 membrane_weight(i, middle + .5 * half, .5 * half));
  }

  // the mean of sin² over an interval tends to 1/2 as the contact broadens.
  const auto [wave, k] = at_point(shape, i, middle);
  const double span = k * (right - left);
  return .5 + (wave * wave - .5) * (std::sin(span) / span);
}

double modal_strike::drive(surface shape, unsigned i) const noexcept {
  if (map == strike_map::bars) {
    // Divide the strike energy by the area of the tip over each bar.
    // Even a sharp tip crosses a narrow seam instead of switching abruptly.
    const double center = position * .01 * limits::modes;
    const double half = std::max(1. / 16, width * .5 * limits::modes);
    const double first = std::max(0., center - half);
    const double last = std::min(double(limits::modes), center + half);
    const double overlap = std::min(last, i + 1.) - std::max(first, double(i));
    return overlap > 0 ? std::sqrt(overlap / (last - first)) : 0;
  }

  const auto [wave, k] =
      map == strike_map::surface ? at_point(shape, i, position * .01) : harmonic(i, position);
  if (!width) {
    return wave;
  }

  // a soft tip spreads the signed impulse over the surface. match the
  // variance of a flat pad (width²/12) and preserve each mode's nodes.
  const double span = k * width;
  return wave * std::exp(-span * span / 24);
}

modal_touch modal_touch::point(double pressure, double at, double span) noexcept {
  if (!pressure) {
    return {};
  }
  return {loss_rate(pressure), at, span};
}

modal_touch modal_touch::felt(double pressure) noexcept {
  return {loss_rate(pressure), 0, 0, true};
}

double modal_touch::rate(surface shape, unsigned i) const noexcept {
  if (!loss || uniform) {
    return loss;
  }
  return loss * contact_weight(shape, i, position, width);
}
} // namespace knf::dsp
