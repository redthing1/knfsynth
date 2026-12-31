#pragma once

#include "knf/dsp/signal.hpp"

namespace knf::dsp {

// residuals of a unit step and a unit change of slope. the same short
// low-pass kernel handles both, without delaying the voice or its inputs.
template <unsigned support> class edge_table {
public:
  static constexpr unsigned radius = support;

private:
  struct point {
    double jump{}, slope{};
  };

  static constexpr unsigned density = 128;
  static constexpr unsigned count = radius * density;
  std::array<point, count + 1> curve{};
  double area{};

  static double impulse(unsigned i, double bandwidth) noexcept {
    if (!i) {
      return bandwidth;
    }
    const double a = signal::pi * i / density;
    const double window = .42 + .5 * std::cos(a / radius) + .08 * std::cos(2 * a / radius);
    return window * std::sin(bandwidth * a) / a;
  }

public:
  explicit edge_table(double bandwidth) noexcept {
    double next = impulse(count, bandwidth);
    for (unsigned i = count; i > 0; --i) {
      const double value = impulse(i - 1, bandwidth);
      curve[i - 1].jump = curve[i].jump - .5 * (value + next) / density;
      next = value;
    }

    const double scale = -.5 / curve[0].jump;
    for (unsigned i = count; i > 0; --i) {
      curve[i - 1].jump *= scale;
      curve[i - 1].slope = curve[i].slope - .5 * (curve[i - 1].jump + curve[i].jump) / density;
      area += (curve[i - 1].slope + curve[i].slope) / density;
    }
  }

  // the slope residuals of a piecewise-linear cycle cancel in pairs.
  // a bent saw leaves one at the reset. remove its small time average.
  double slope_mean(double rate) const noexcept {
    return area * rate * rate;
  }

  static bool local(double rate) noexcept {
    return radius * rate <= .5;
  }

  template <bool local>
  double periodic(double phase, double rate, double jump, double slope = 0) const noexcept {
    const double reach = rate * radius;
    const auto at = [&](double distance, double amplitude) {
      const double t = distance * (density / rate);
      const auto i = std::min(unsigned(t), count - 1);
      const auto a = curve[i], b = curve[i + 1];
      const double u = t - i;
      const auto blend = [u](double a, double b) { return a + u * (b - a); };
      if (!jump) {
        return slope * rate * blend(a.slope, b.slope);
      }
      if (!slope) {
        return amplitude * blend(a.jump, b.jump);
      }
      return amplitude * blend(a.jump, b.jump) + slope * rate * blend(a.slope, b.slope);
    };

    // at most one edge can reach this sample when the support fits half a cycle.
    if constexpr (local) {
      const double other = 1 - phase;
      const double distance = std::min(phase, other);
      return distance < reach ? at(distance, phase < other ? jump : -jump) : 0;
    }

    // at high pitches the support spans adjacent periods.
    double sum = 0;
    for (double p = phase; p < reach; ++p) {
      sum += at(p, jump);
    }
    for (double p = 1 - phase; p < reach; ++p) {
      sum += at(p, -jump);
    }
    return sum;
  }

  // a single crossing can use a period exactly as long as the kernel.
  double crossing(double time, double speed, double jump, double slope) const noexcept {
    constexpr double period = 2 * radius;
    return periodic<true>(time / period, 1 / period, jump, slope * speed * period);
  }
};

inline constexpr double edge_bandwidth = .82;
inline const edge_table<14> edges(edge_bandwidth);

// the long tails assume steady pitch. a shorter residual follows rapid
// changes in speed with less ringing at the expense of a broader shoulder.
inline const edge_table<4> swept_edges(1.);

struct phase_motion {
  double shift, change, peak, mean, increment, second, third, reach;

  struct sweep {
    double shift, amount;
  };

  void advance(double before, double after) noexcept;

  double correct(
      double phase, double rate, sweep edge, double jump, double slope
  ) const noexcept {
    if (std::min(phase, 1 - phase) > edges.radius * std::abs(rate) + reach) {
      return 0;
    }
    return crossing(phase, rate, edge, jump, slope);
  }

  sweep movement(double step) const noexcept {
    // shallow fm needs a steady taper. as the phase begins to reverse,
    // use the local velocity for bandwidth alone. never change the phase.
    const double scale = 1 / std::max(std::abs(step), .0001);
    const double excursion = peak * scale;
    if (excursion <= .25) {
      return {mean, 0};
    }

    const double variation = swept_edges.radius * change * scale;
    if (excursion >= 1) {
      return {shift, signal::smoothstep(signal::unit(variation))};
    }

    const double depth = signal::smoothstep((excursion - .25) / .75);
    const double local = mean + depth * (shift - mean);
    return {local, signal::smoothstep(signal::unit(variation * depth))};
  }

private:
  double crossing(
      double phase, double rate, sweep edge, double jump, double slope
  ) const noexcept;
};

inline double swept_edge(
    double phase, double speed, double amount, double jump, double slope
) noexcept {
  const double rate = std::min(.5, std::abs(speed));
  if (!amount) {
    return edges.periodic<false>(phase, rate, jump, slope);
  }
  const double fast = swept_edges.periodic<false>(phase, rate, jump, slope);
  if (amount >= 1) {
    return fast;
  }

  const double steady = edges.periodic<false>(phase, rate, jump, slope);
  return steady + amount * (fast - steady);
}

} // namespace knf::dsp
