#pragma once

#include "knf/dsp/effects/ladder.hpp"

namespace knf::dsp::driven_ladder {

inline double root(double x) noexcept {
  return std::sqrt(x);
}

inline double peak(double x, double y) noexcept {
  return std::max(x, y);
}

#if defined(__clang__) || defined(__GNUC__)
using pair_value = double __attribute__((vector_size(16)));

inline pair_value root(pair_value x) noexcept {
  return pair_value{std::sqrt(x[0]), std::sqrt(x[1])};
}

inline double peak(double x, pair_value y) noexcept {
  return std::max(x, std::max(y[0], y[1]));
}
#endif

// the two ladders use the same input pair and junction law. their
// wiring determines which voltage each junction sees.
struct junctions {
  double drive, cells, scale, knee;
  double input_loss = 1, depth = 0;

  explicit junctions(const control_values& m) noexcept {
    drive = ladder_drive(m);
    cells = .2 + .01 * m.cells();
    scale = drive * drive * cells * cells / 15;
    knee = 4 / (drive * drive);
  }

  // central differences underestimate the rate at a steep crossing.
  // fit the local bend against the first alias band for each circuit.
  // the correction fades at low levels and cannot reverse the slope.
  template <typename Value>
  Value slope(
      Value input, Value rate, Value curvature, double bend, double weight
  ) const noexcept {
    const Value power =
        knee + input * input + weight * rate * rate + .5 * curvature * curvature;
    return rate * (1 + bend * input * curvature / power);
  }

  // the [3/2] Padé current v * (1+t) / (1+6t) keeps a positive
  // slope even under extreme drive.
  template <typename Value> Value load(Value voltage) noexcept {
    const Value t = scale * voltage * voltage;
    depth = peak(depth, t);
    return t;
  }

  // average the differential pair over a local ramp with triangular weights.
  // the second primitive is x * sqrt(x*x + 2.25) / 2. its divided difference
  // below stays accurate even at zero level and zero slope.
  template <typename Value> Value excite(Value delta, Value gradient, Value loop) noexcept {
    const Value x = drive * delta;
    const Value slope = drive * gradient;
    const Value left = x - slope;
    const Value right = x + slope;
    const Value a = root(2.25 + left * left);
    const Value b = root(2.25 + x * x);
    const Value c = root(2.25 + right * right);
    const Value product = (a + b) * (b + c);
    const Value numerator = 3 * product + slope * slope - 4 * x * x;
    const Value denominator = (a + c) * product;
    input_loss = peak(input_loss, denominator / numerator);
    return delta * numerator / (denominator + loop * numerator);
  }

  filter_peaks peaks() const noexcept {
    const double cell_loss = (1 + 6 * depth) / (1 + depth);
    return {input_loss * input_loss - 1, cell_loss * cell_loss - 1};
  }
};

using point = oversampler_4x::point;

template <std::size_t count, std::size_t n>
std::array<double, n> solve(
    auto& filter, auto& sides, const std::array<point, n>& input
) noexcept {
  std::array<double, n> out;
  for (unsigned ch = 0; ch < n; ++ch) {
    const auto [x, slope, curvature] = input[ch];
    auto state = std::span(sides[ch].circuit.state).template first<count>();
    out[ch] = filter.step(state, x, slope, curvature);
  }
  return out;
}

#if defined(__clang__) || defined(__GNUC__)
// pack corresponding capacitors for the same arithmetic at full
// precision in both channels. idle return capacitors stay untouched.
template <std::size_t count>
std::array<double, 2> solve(
    auto& filter, auto& sides, const std::array<point, 2>& input
) noexcept {
  auto& left = sides[0].circuit.state;
  auto& right = sides[1].circuit.state;
  std::array<pair_value, count> state;
  for (unsigned i = 0; i < count; ++i) {
    state[i] = pair_value{left[i], right[i]};
  }
  const pair_value x{input[0].value, input[1].value};
  const pair_value slope{input[0].slope, input[1].slope};
  const pair_value curvature{input[0].curvature, input[1].curvature};
  const auto y = filter.step(std::span(state), x, slope, curvature);
  for (unsigned i = 0; i < count; ++i) {
    left[i] = state[i][0];
    right[i] = state[i][1];
  }
  return {y[0], y[1]};
}
#endif

} // namespace knf::dsp::driven_ladder
