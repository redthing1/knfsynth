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

struct ladder {
  driven_ladder::junctions junctions;
  unsigned tap;
  double feedback, g, predictor, slope_scale;
  double power{}, load{};

  explicit ladder(const control_values& m) noexcept
      : junctions(m), tap(ladder_tap(m)), feedback(ladder_feedback(m, onset)) {
    if (feedback > onset) {
      // the first junction swings √113 times as far as the last at
      // onset. estimate the resulting pitch pull from the cubic terms
      // of the pair and cells, then refine for finite amplitude.
      const double extra = feedback - onset;
      const double cells = junctions.cells * junctions.cells;
      power = extra / (1365 - 148 * cells + extra * (142 - 20 * cells));
      load = 9.5 * cells + .07 * extra;
    }
  }

  void tune(double cutoff) noexcept {
    g = diode_clock(cutoff);
    if (power) {
      const double warp = g * g;
      g *= 1 + power * (load * (1 - 1.8 * warp) + 136 * warp * warp);
    }
    predictor = 1 / (1 + 3 * g);
    slope_scale = feedback * 2 * g / (1 + 2 * g * g);
  }

  // linearise current at the predicted voltage drop. each row relates
  // this current to both adjacent currents, even during overload.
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
    const Value voltage = junctions.drive * delta;
    const Value guess = delta / driven_ladder::root(1 + voltage * voltage);
    const Value first = predictor * (state[0] + g * (2 * guess + state[1]));

    const auto a = linearize(state[0], first, 3);
    const auto b = linearize(state[1], state[1], 2);
    const auto c = linearize(state[2], state[2], 2);
    const auto d = linearize(state[3], state[3], 1);

    // eliminate both outer currents, leaving a two by two system.
    const Value left = 1 / a.diagonal;
    const Value right = 1 / d.diagonal;
    const Value offset1 = a.offset * left;
    const Value offset4 = d.offset * right;
    const Value gain1 = a.link * left;
    const Value gain4 = d.link * right;

    const Value upper = b.diagonal - b.link * gain1;
    const Value lower = c.diagonal - c.link * gain4;
    const Value inverse = 1 / (upper * lower - b.link * c.link);
    const Value p = b.offset + b.link * offset1;
    const Value q = c.offset + c.link * offset4;

    // currents are now affine in the input pair current. close the
    // feedback around the last capacitor voltage without a sample delay.
    const Value offset2 = (lower * p + b.link * q) * inverse;
    const Value offset3 = (upper * q + c.link * p) * inverse;
    const Value coupling = 2 * b.link * gain1 * inverse;
    const Value gain2 = lower * coupling;
    const Value gain3 = c.link * coupling;
    const Value change = (1 - gain4) * offset3 - offset4;
    const Value loop = feedback * g * (1 - gain4) * gain3;
    const Value source =
        junctions.excite(delta - feedback * g * change, slope - slope_scale * change, loop);

    const Value i2 = offset2 + gain2 * source;
    const Value i3 = offset3 + gain3 * source;
    const Value i1 = offset1 + gain1 * (2 * source + i2);
    const Value i4 = offset4 + gain4 * i3;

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
  filter.tune(pitch.base);

  const auto step = [&](const auto& points, std::optional<double> at) {
    if (at) {
      filter.tune(*at);
    }
    return driven_ladder::solve<4>(filter, sides, points);
  };
  const auto process = [&](const auto& input, filter_mix balance) {
    return oversample(*this, input, pitch, balance, step);
  };

  const double gain = ladder_gain(m, filter.feedback);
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
           return output(tap, second, third, fourth) /
                  (input + std::min(feedback, onset - .001));
         });
}

} // namespace knf::dsp
