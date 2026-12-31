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

struct input_pair {
  double input_loss = 1;

  // central differences underestimate the rate at a steep crossing.
  // fit the local bend against the first alias band for each circuit.
  // the correction fades at low levels and cannot reverse the slope.
  template <typename Value>
  Value slope(
      Value input, Value rate, Value curvature, double bend, double weight
  ) const noexcept {
    const Value power = 4 + input * input + weight * rate * rate + .5 * curvature * curvature;
    return rate * (1 + bend * input * curvature / power);
  }

  // average the differential pair over a local ramp with triangular weights.
  // the second primitive is x * sqrt(x*x + 2.25) / 2. its divided difference
  // below stays accurate even at zero level and zero slope.
  template <typename Value> Value excite(Value x, Value slope, Value loop) noexcept {
    const Value left = x - slope;
    const Value right = x + slope;
    const Value a = root(2.25 + left * left);
    const Value b = root(2.25 + x * x);
    const Value c = root(2.25 + right * right);
    const Value product = (a + b) * (b + c);
    const Value numerator = 3 * product + slope * slope - 4 * x * x;
    const Value denominator = (a + c) * product;
    input_loss = peak(input_loss, denominator / numerator);
    return x * numerator / (denominator + loop * numerator);
  }

  double loss() const noexcept {
    return input_loss * input_loss - 1;
  }
};

// the two ladders use the same input pair and junction law. their
// wiring determines which voltage each junction sees.
struct junctions {
  double cells{}, scale{};
  input_pair pair;
  double depth{};

  explicit junctions(const control_values& m) noexcept {
    set(.2 + .01 * m.cells());
  }

  // a change in junction current also moves the ringing pitch. keep
  // its compensation on the same sample as the voltage curve.
  bool set(double value) noexcept {
    if (cells == value) {
      return false;
    }
    cells = value;
    scale = cells * cells / 15;
    return true;
  }

  // the [3/2] Padé current v * (1+t) / (1+6t) keeps a positive
  // slope even under extreme drive.
  template <typename Value> Value load(Value voltage) noexcept {
    const Value t = scale * voltage * voltage;
    depth = peak(depth, t);
    return t;
  }

  filter_peaks peaks() const noexcept {
    const double cell_loss = (1 + 6 * depth) / (1 + depth);
    return {pair.loss(), cell_loss * cell_loss - 1};
  }
};

// the capacitors store junction volts. a live input edit shouldn't
// multiply the energy of an already ringing loop.
struct input_gain {
  double target, slew;

  input_gain(const control_values& m, double rate) noexcept
      : target(ladder_drive(m)), slew(signal::response_step(rate, 3)) {}

  // the four cell drops move apart as the ladder rings. use their
  // differences so even a large steady bias leaves the drive neutral.
  static double motion(const auto& state) noexcept {
    double power = 0;
    for (unsigned i = 1; i < 4; ++i) {
      const double difference = state[i] - state[i - 1];
      power += difference * difference;
    }
    return power;
  }

  double next(double gain) const noexcept {
    if (!gain || std::abs(target - gain) < 1e-10) {
      return target;
    }

    // a relative step gives opposite edits reciprocal gain curves.
    const double step = slew * (target - gain) / (target + gain);
    return gain * (1 + step) / (1 - step);
  }

  template <std::size_t driven = std::dynamic_extent>
  void approach(auto& side, double ring_power = 0, double motion_scale = 1.) const noexcept {
    if (side.drive == target || side.circuit.sleeping()) {
      return;
    }

    const double previous = side.drive;
    side.drive = next(previous);
    side.inverse_drive = 1 / side.drive;
    if (!previous) {
      return;
    }

    // in the linear region the state follows input gain. above .05 V
    // of movement preserve the charge. only a self-sustaining loop
    // may grow louder as drive falls.
    constexpr double knee = .05 * .05;
    // an output capacitor after makeup gain shares the release but not the drive.
    auto state = std::span(side.circuit.state).template subspan<0, driven>();
    const bool preserve = ring_power > 0 || side.drive > previous;
    double weight = preserve ? motion_scale * motion(state) / knee : 0;

    // a driven bass note can store much more charge than the loop can
    // sustain. let that excess follow falling drive. the last drop
    // catches the zero crossings of the fourth capacitor.
    if (ring_power > 0 && side.drive < previous) {
      const double drop = state[2] - state[3];
      const double energy = state[3] * state[3] + .5 * drop * drop;
      weight = std::min(weight, std::max(0., 2 - energy / (1.25 * ring_power)));
    }
    if (weight >= 1) {
      return;
    }

    // interpolate inverse power so an edit and its reverse cancel.
    const double ratio = side.drive / previous;
    const double scale = ratio / std::sqrt(1 + weight * (ratio * ratio - 1));
    for (auto& voltage : state) {
      voltage *= scale;
    }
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
    auto& side = sides[ch];
    auto state = std::span(side.circuit.state).template first<count>();
    out[ch] = side.inverse_drive *
              filter.step(state, x * side.drive, slope * side.drive, curvature * side.drive);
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
  const pair_value drive{sides[0].drive, sides[1].drive};
  const pair_value inverse{sides[0].inverse_drive, sides[1].inverse_drive};
  const auto y =
      inverse * filter.step(std::span(state), x * drive, slope * drive, curvature * drive);
  for (unsigned i = 0; i < count; ++i) {
    left[i] = state[i][0];
    right[i] = state[i][1];
  }
  return {y[0], y[1]};
}
#endif

template <class Circuit>
void run_cells(
    cell_ladder_state& memory,
    const control_values& m,
    cutoff_motion pitch,
    filter_audio audio,
    filter_peaks& peaks,
    double rate,
    bool gated
) noexcept {
  auto& sides = memory.sides;
  auto& motion = memory.motion;
  auto& cells = memory.cells;
  constexpr double onset = Circuit::onset;
  Circuit filter(m);
  motion.set(m, filter.feedback, rate);
  cells.set(filter.junctions.cells, rate);
  filter.tune(pitch.base);

  const auto step = [&](const auto& points, std::optional<double> at) {
    if (at) {
      filter.tune(*at);
    }
    return filter.bass.apply(sides, solve<4>(filter, sides, points));
  };
  const input_gain level(m, rate);
  const auto process = [&](const auto& input, filter_mix balance) {
    const auto control = motion.next(balance.gain);
    const bool cells_changed = filter.junctions.set(cells.next());
    balance.gain = control.gain;
    filter.bass.set(control.balance);
    filter.output = {control.tap, control.loop, onset};
    if (control.loop != filter.feedback || (cells_changed && control.loop > onset)) {
      filter.set_feedback(control.loop);
      if (!pitch.connected()) {
        filter.tune(pitch.base);
      }
    }

    for (unsigned i = 0; i < input.size(); ++i) {
      level.approach(sides[i], filter.ring_power);
    }
    return oversample(memory, input, pitch, balance, step);
  };

  resonate(memory, audio, pitch, m, rate, gated, process);
  peaks.include(filter.junctions.peaks());
}

} // namespace knf::dsp::driven_ladder
