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
using radial_mode = std::array<float, intervals + 1>;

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
  radial_mode table{};
  double peak = 0;
  for (unsigned i = 0; i < intervals; ++i) {
    const double value = bessel(order, root * i / intervals);
    table[i] = float(value);
    peak = std::max(peak, std::max(value, -value));
  }
  for (auto& sample : table) {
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

double radial_power(const radial_mode& mode, double radius) noexcept {
  const double at = radius * intervals;
  const auto i = std::min(unsigned(at), intervals - 1);
  const double level = mode[i] + (at - i) * (double(mode[i + 1]) - mode[i]);
  return level * level;
}

double membrane_weight(unsigned i, double middle, double half) noexcept {
  const auto& mode = membrane[i];
  if (half < 1.e-8) {
    return radial_power(mode, middle);
  }

  // integrate squared displacement across the finger with a six-point Gauss rule.
  const auto both = [&](double x) {
    return radial_power(mode, middle + half * x) + radial_power(mode, middle - half * x);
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
  // on a bell the two ends of the ruler are the same point in the mode pattern.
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

  // half-waves along the long axis of a plate and around half the bell.
  constexpr unsigned plate[]{1, 2, 3, 1, 2, 4, 3, 4};
  constexpr unsigned bell[]{2, 2, 3, 3, 4, 5, 6, 7};
  const unsigned n = rim ? bell[i] : shape == surface::plate ? plate[i] : i + 1;
  const double wave = signal::sine(.5 * n * middle + (rim ? .25 : 0.));
  if (right - left < 1.e-8) {
    return wave * wave;
  }

  // the mean of sin² over an interval tends to 1/2 as the contact broadens.
  const double span = signal::pi * n * (right - left);
  return .5 + (wave * wave - .5) * (std::sin(span) / span);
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
