#include "knf/dsp/effects/cascade.hpp"
#include "knf/dsp/effects/driven_ladder.hpp"

namespace knf::dsp {
namespace {

using driven_ladder::root;

struct slew_limiter {
  filter_peaks loss;
  double cells{}, scale{};

  explicit slew_limiter(const control_values& m) noexcept {
    set(.2 + .015 * m.cells());
  }

  bool set(double value) noexcept {
    if (value == cells) {
      return false;
    }
    cells = value;
    scale = cells * cells;
    return true;
  }

  // limit the charging current, so a large constant voltage can pass
  // through a stage while a sudden change takes time to reach it.
  template <typename Value> Value pole(Value drop, double g) noexcept {
    const Value load = scale * drop * drop;
    loss.cells = driven_ladder::peak(loss.cells, load);
    return g / (g + root(1 + load));
  }

  // include the local ramp in the first stage's drive. even at a zero
  // crossing, a fast edge draws current across the sampling interval.
  template <typename Value>
  Value current(Value drop, Value slope, Value loop, double step) noexcept {
    const Value prediction = drop / root(1 + drop * drop + 2 * slope * slope);
    const Value change = slope - step * prediction;
    const Value load = drop * drop + 2 * change * change;
    loss.input = driven_ladder::peak(loss.input, load);
    return drop / (root(1 + load) + loop);
  }

  filter_peaks peaks() const noexcept {
    return loss;
  }
};

struct cascade {
  static constexpr double onset = 4;
  static constexpr double limit = 25;
  slew_limiter junctions;
  ladder_output output;
  ladder_bass bass;
  double feedback, g, slope_scale, ring_power;

  explicit cascade(const control_values& m) noexcept : junctions(m) {
    set_feedback(ladder_feedback(m, onset));
  }

  void set_feedback(double value) noexcept {
    feedback = value;
    const double ratio = value / onset;
    ring_power = std::max(0., ratio * ratio - 1) / limit;
  }

  void tune(double cutoff) noexcept {
    g = std::tan(signal::pi * .25 * cutoff);
    bass.tune(g);
    if (ring_power) {
      // at onset the four drops carry 8:4:2:1 of the last tap's power.
      // compensate their cubic loss of speed, with a correction for
      // finite swing and the time between stored and current voltages.
      const double cells = junctions.scale;
      const double cubic = .75 + 21. / 32 * cells;
      const double slew = g * (1.75 - .84 * cells);
      const double swing = .125 - .09 * cells + g * g * (8.75 - 1.4 * cells);
      g *= 1 + ring_power * (cubic + slew + limit * ring_power * swing);
    }
    slope_scale = 2 * g / (1 + g * g);
  }

  template <typename Value>
  Value step(std::span<Value, 4> state, Value input, Value slope, Value) noexcept {
    const Value drop2 = state[0] - state[1];
    const Value drop3 = state[1] - state[2];
    const Value drop4 = state[2] - state[3];
    const Value h2 = junctions.pole(drop2, g);
    const Value h3 = junctions.pole(drop3, g);
    const Value h4 = junctions.pole(drop4, g);

    // at cutoff the last two differences give the two quadratures
    // of the ringing note. feed their curvature back to limit the
    // oscillation while leaving the gain at dc unchanged.
    const Value bend = drop3 - drop4;
    const Value energy = drop4 * drop4 + bend * bend;
    const Value damping = feedback * (1 - 1 / root(1 + limit * energy));

    // each voltage is affine in the current of the first stage.
    const Value b = state[1] + h2 * drop2;
    const Value c = state[2] + h3 * (b - state[2]);
    const Value d = state[3] + h4 * (c - state[3]);
    const Value returned = feedback * d + damping * (b - 2 * c + d);
    const Value gain = h2 * (damping + h3 * ((feedback + damping) * h4 - 2 * damping));

    // close the local and global loops together, then advance all four
    // capacitors using this same instant of the input ramp.
    const Value delta = input - returned - state[0];
    const Value edge = slope - slope_scale * feedback * drop4;
    const Value step = g * junctions.current(delta, edge, g * (1 + gain), slope_scale);
    const Value move2 = h2 * step;
    const Value move3 = h3 * move2;
    const Value second = b + move2;
    const Value third = c + move3;
    const Value fourth = d + h4 * move3;

    state[0] += 2 * step;
    state[1] = 2 * second - state[1];
    state[2] = 2 * third - state[2];
    state[3] = 2 * fourth - state[3];
    return output.buffered(second, third, fourth);
  }
};

} // namespace

void cascade_state::run(
    const control_values& m,
    cutoff_motion pitch,
    filter_audio audio,
    filter_peaks& peaks,
    double rate,
    bool gated
) noexcept {
  driven_ladder::run_cells<cascade>(*this, m, pitch, audio, peaks, rate, gated);
}

std::complex<double> cascade_response(
    const control_values& m, double frequency, double cutoff
) noexcept {
  return buffered_response(m, frequency, cutoff, ladder_feedback(m, cascade::onset));
}

} // namespace knf::dsp
