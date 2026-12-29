#include "knf/dsp/effects/diode.hpp"
#include "knf/dsp/effects/driven_ladder.hpp"

#include <numbers>

namespace knf::dsp {
namespace {

// the first capacitor is half the size of the other three. working
// back from the last junction gives 1 + 8s + 10s² + 4s³ + s⁴/2,
// which reaches -17 at s = j√2.
constexpr double onset = 17;

double diode_clock(double cutoff) noexcept {
  return std::tan(signal::pi * cutoff * .25) / std::numbers::sqrt2;
}

// each tap sees all the junctions above it. take the mean current
// to keep dc gain and overload headroom consistent across taps.
template <typename Value>
Value output(unsigned tap, Value second, Value third, Value fourth) noexcept {
  if (tap == 1) {
    return (second + third + fourth) / 3.;
  }
  return tap == 2 ? .5 * (third + fourth) : fourth;
}

template <typename Value> struct branch {
  Value offset, link, diagonal;
};

template <typename Value> struct current {
  Value offset, gain;

  Value at(Value input) const noexcept {
    return offset + gain * input;
  }
};

// solve the three passive rows in parallel with the first predictor.
// each branch current is affine in the first junction current.
template <typename Value>
std::array<current<Value>, 3> solve_load(
    branch<Value> b, branch<Value> c, branch<Value> d
) noexcept {
  const Value bc = b.link * c.link;
  const Value upper = b.diagonal * c.diagonal - bc;
  const Value lower = c.diagonal * d.diagonal - c.link * d.link;
  const Value inverse = 1 / (b.diagonal * lower - bc * d.diagonal);
  const Value left = b.diagonal * c.offset + c.link * b.offset;
  const Value right = d.diagonal * c.offset + c.link * d.offset;

  const Value offset2 = lower * b.offset + b.link * right;
  const Value offset3 = d.diagonal * left + b.diagonal * c.link * d.offset;
  const Value offset4 = upper * d.offset + d.link * left;
  return {
      current<Value>{offset2 * inverse, b.link * lower * inverse},
      current<Value>{offset3 * inverse, bc * d.diagonal * inverse},
      current<Value>{offset4 * inverse, bc * d.link * inverse}
  };
}

struct ladder {
  driven_ladder::junctions junctions;
  unsigned tap;
  double feedback, g, predictor, slope_scale;
  double ring_power{}, cell_pull{};

  explicit ladder(const control_values& m) noexcept : junctions(m), tap(ladder_tap(m)) {
    set_feedback(ladder_feedback(m, onset));
  }

  void set_feedback(double value) noexcept {
    feedback = value;
    ring_power = 0;
    if (feedback > onset) {
      // the first junction swings √113 times as far as the last at
      // onset. estimate the resulting pitch pull from the cubic terms
      // of the pair and cells, then refine for finite amplitude.
      const double extra = feedback - onset;
      const double cells = junctions.cells * junctions.cells;
      ring_power = extra / (1365 - 148 * cells + extra * (142 - 20 * cells));
      cell_pull = 9.5 * cells + .07 * extra;
    }
  }

  void tune(double cutoff) noexcept {
    g = diode_clock(cutoff);
    if (ring_power) {
      const double warp = g * g;
      g *= 1 + ring_power * (cell_pull * (1 - 1.8 * warp) + 136 * warp * warp);
    }
    predictor = 1 / (1 + 3 * g);
    slope_scale = feedback * 2 * g / (1 + 2 * g * g);
  }

  // linearise at the predicted voltage drop. the resulting row is
  // diagonal * current = offset + link * (left + right).
  // positive slopes keep this system diagonally dominant under load.
  template <typename Value>
  branch<Value> linearize(Value state, Value drop, double neighbours) noexcept {
    const Value t = junctions.load(drop);
    const Value denominator = 1 + 6 * t;
    const Value product = denominator * (1 + t);
    const Value link = g * (product - 10 * t);
    const Value offset = state * product + (drop - state) * (10 * t);
    return {offset, link, denominator * denominator + neighbours * link};
  }

  template <typename Value>
  Value step(std::span<Value, 4> state, Value input, Value slope, Value curvature) noexcept {
    slope = junctions.slope(input, slope, curvature, .6875, .25);

    // the small first capacitor can cross the knee in one substep.
    // predict its midpoint with a bounded input before closing the loop.
    const Value delta = input - feedback * state[3];
    const Value guess = delta / driven_ladder::root(1 + delta * delta);
    const Value drop = predictor * (state[0] + g * (2 * guess + state[1]));

    const auto a = linearize(state[0], drop, 3);
    const auto b = linearize(state[1], state[1], 2);
    const auto c = linearize(state[2], state[2], 2);
    const auto d = linearize(state[3], state[3], 1);

    // close the first junction against this load. the last capacitor
    // is charged by the difference of the third and fourth currents.
    const auto [second, third, fourth] = solve_load(b, c, d);
    const Value inverse = 1 / (a.diagonal - second.gain * a.link);
    const current<Value> first{
        (a.offset + a.link * second.offset) * inverse, 2 * a.link * inverse
    };
    const current<Value> charge{third.offset - fourth.offset, third.gain - fourth.gain};

    // include the resulting feedback inside this same substep.
    const Value change = charge.at(first.offset);
    const Value loop = feedback * g * charge.gain * first.gain;
    const Value source =
        junctions.excite(delta - feedback * g * change, slope - slope_scale * change, loop);

    const Value i1 = first.at(source);
    const Value i2 = second.at(i1);
    const Value i3 = third.at(i1);
    const Value i4 = fourth.at(i1);

    // store voltage differences so each junction sees its own drop.
    state[0] += 2 * g * (2 * (source - i1) + i2 - i1);
    state[1] += 2 * g * (i1 + i3 - 2 * i2);
    state[2] += 2 * g * (i2 + i4 - 2 * i3);
    state[3] += 2 * g * (i3 - i4);
    return output(tap, i2, i3, i4);
  }
};

} // namespace

void diode_state::run(
    const control_values& m,
    cutoff_motion pitch,
    filter_audio audio,
    filter_peaks& peaks,
    double rate,
    bool gated
) noexcept {
  ladder filter(m);
  motion.set(m, filter.feedback, rate);
  filter.tune(pitch.base);

  const auto step = [&](const auto& points, std::optional<double> at) {
    if (at) {
      filter.tune(*at);
    }
    return driven_ladder::solve<4>(filter, sides, points);
  };
  const driven_ladder::input_gain level(m, rate);
  const auto process = [&](const auto& input, filter_mix balance) {
    const auto control = motion.next(balance.gain);
    balance.gain = control.gain;
    if (control.loop != filter.feedback) {
      filter.set_feedback(control.loop);
      if (!pitch.connected()) {
        filter.tune(pitch.base);
      }
    }

    for (unsigned i = 0; i < input.size(); ++i) {
      level.approach(sides[i], filter.feedback > onset);
    }
    return oversample(*this, input, pitch, balance, step);
  };

  const double gain = signal::gain(m.trim());
  resonate(
      *this,
      audio,
      pitch,
      {gain, m.mix() * .01, signal::switch_step(rate)},
      gated ? 0 : rate,
      process
  );
  peaks.include(filter.junctions.peaks());
}

std::complex<double> diode_response(
    const control_values& m, double frequency, double cutoff
) noexcept {
  const double feedback = ladder_feedback(m, onset);
  const double loop = feedback < onset ? feedback : onset - .001;
  const double g = diode_clock(cutoff);
  const unsigned tap = ladder_tap(m);

  // start at the output and sum the currents demanded by each capacitor.
  // show the peak from the stable side at the pitch of the sustained note.
  return ladder_gain(m, feedback) * oversampler_4x::response(frequency, [&](double f) {
           const std::complex<double> s{0., std::tan(signal::pi * f) / g};
           const std::complex<double> fourth = 1.;
           const auto third = 1. + s;
           const auto second = (2. + s) * third - fourth;
           const auto first = (2. + s) * second - third;
           const auto input = .5 * ((3. + s) * first - second);
           return output(tap, second, third, fourth) / (input + loop);
         });
}

} // namespace knf::dsp
