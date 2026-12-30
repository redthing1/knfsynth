#pragma once

#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/slice.hpp"
#include "knf/patch/module.hpp"

#include <algorithm>
#include <array>
#include <cmath>

namespace knf::dsp {

struct table_comb {
  double mix, lag;

  static table_comb from(const control_values& m) noexcept {
    return {m.odd() * .005, 1. / m.comb_step()};
  }

  std::array<double, 2> response(double harmonic) const noexcept {
    const double phase = signal::tau * harmonic * lag;
    return {combine(1., std::cos(phase), mix), mix * std::sin(phase)};
  }

  template <class T> static T combine(T a, T b, T mix) noexcept {
    return a - std::abs(mix) * a - mix * b;
  }
};

struct comb_history {
  double mix{};
  std::array<double, 3> history{.5, .5, .5};
};

class comb_motion {
  double start{}, slope{}, bend{}, cubic{};
  unsigned elapsed{};
  bool offset{};

public:
  bool operator==(const comb_motion&) const = default;

  ramp mix;
  double fastest{};

  void prepare(
      const render_slice& time, comb_history& previous, const control_values& m, bool fresh
  ) noexcept {
    const auto [amount, lag] = table_comb::from(m);
    if (fresh) {
      previous.mix = amount;
      previous.history.fill(lag);
    }
    mix = time.ramp_to(previous.mix, amount);

    // a corner in delay is a jump in pitch. a cubic b-spline gives the
    // second read continuous speed even when the host splits an interval.
    const auto [a, b, c] = previous.history;
    if (!time.remaining) {
      previous.history = {b, c, lag};
    }
    offset = (mix.start || mix.step) && (lag != .5 || c != .5 || b != .5 || a != .5);
    if (!offset) {
      return;
    }
    elapsed = time.elapsed;
    const double step = 1. / (time.elapsed + time.frames + time.remaining);
    const double left = b - a;
    const double middle = c - b;
    const double right = lag - c;
    // the derivative is a weighted average of these three differences.
    fastest = std::max({std::abs(left), std::abs(middle), std::abs(right)}) * step;
    start = b + (middle - left) / 6;
    slope = .5 * (left + middle) * step;
    bend = .5 * (middle - left) * step * step;
    cubic = ((right - middle) - (middle - left)) * step * step * step / 6;
  }

  // at half a cycle both reads use the same fractional delay. combine their
  // windows before interpolation, including when a row is shared by the stack.
  bool shifted() const noexcept {
    return offset;
  }

  double lag(unsigned frame) const noexcept {
    const double t = elapsed + frame;
    return start + t * (slope + t * (bend + t * cubic));
  }

  double speed(unsigned frame) const noexcept {
    const double t = elapsed + frame;
    return slope + t * (2 * bend + t * 3 * cubic);
  }
};

} // namespace knf::dsp
