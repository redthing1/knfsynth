#include "knf/dsp/effects/transistor.hpp"
#include "knf/dsp/effects/ladder.hpp"

namespace knf::dsp {
namespace {

double feedback_for(const control_values& m) noexcept {
  return 4 * std::pow(m.q() / catalog::resonance_onset, 1.35);
}

double integration_gain(double cutoff, double feedback, double cells) noexcept {
  const double g = std::tan(signal::pi * .25 * cutoff);
  // conduction drops as the ringing cells fill. approximate the shift
  // of the steady fundamental, leaving driven transients free to bend.
  const double extra = std::max(0., feedback - 4);
  const double depth = cells * cells;
  const double warp = g * g * (26 - 128 * g * g * depth);
  return g * (1 + depth * extra / (19 + 8 * extra + warp));
}

double root(double x) noexcept {
  return std::sqrt(x);
}

double peak(double x, double y) noexcept {
  return std::max(x, y);
}

#if defined(__clang__) || defined(__GNUC__)
using pair_value = double __attribute__((vector_size(16)));

pair_value root(pair_value x) noexcept {
  return pair_value{std::sqrt(x[0]), std::sqrt(x[1])};
}

double peak(double x, pair_value y) noexcept {
  return std::max(x, std::max(y[0], y[1]));
}
#endif

template <typename Value> struct conductance {
  Value numerator, denominator;
};

// average the differential pair over a local ramp with triangular weights.
// the second primitive is x * sqrt(x*x + 2.25) / 2. its divided difference
// below stays accurate even at zero level and zero slope.
template <typename Value> conductance<Value> pair_gain(Value x, Value slope) noexcept {
  const Value left = x - slope;
  const Value right = x + slope;
  const Value a = root(2.25 + left * left);
  const Value b = root(2.25 + x * x);
  const Value c = root(2.25 + right * right);
  const Value product = (a + b) * (b + c);
  return {3 * product + slope * slope - 4 * x * x, (a + c) * product};
}

template <typename Value> using stages = std::array<Value, 4>;

struct ladder {
  double feedback, drive, g, slope_scale, cells;
  double scale, first, second;
  unsigned tap;
  double loss = 1, cell_peak = 0;

  ladder(const control_values& m, double cutoff) noexcept {
    feedback = feedback_for(m);
    drive = ladder_drive(m);
    cells = .2 + .01 * m.cells();
    scale = drive * drive * cells * cells / 15;
    tap = ladder_tap(m);
    tune(cutoff);
  }

  void tune(double cutoff) noexcept {
    g = integration_gain(cutoff, feedback, cells);
    slope_scale = feedback * 2 * g / (1 + g * g);
    first = 12 - 3 * g;
    second = 36 + 6 * g;
  }

  template <typename Value>
  Value step(stages<Value>& state, Value input, Value slope) noexcept {
    // one tangent per cell at its stored voltage. the [3/2] Padé current
    // s*(1+t)/(1+6t) keeps a positive slope even under extreme drive.
    stages<Value> offset, gain;
    for (unsigned i = 0; i < 4; ++i) {
      const Value s = state[i];
      const Value t = scale * s * s;
      cell_peak = peak(cell_peak, t);
      const Value inverse = 1 / (1 + g + t * (first + second * t));
      offset[i] = s * (1 + t) * (1 + 6 * t) * inverse;
      gain[i] = g * (1 + t * (6 * t - 3)) * inverse;
    }

    // each current is affine in the input current. compose all four
    // before solving the feedback, with no delay inside the loop.
    for (unsigned i = 1; i < 4; ++i) {
      offset[i] += gain[i] * offset[i - 1];
      gain[i] *= gain[i - 1];
    }

    // use the fourth capacitor current to estimate the slope of the
    // feedback signal. this matters near a strongly resonating cutoff.
    const Value delta = input - feedback * offset[3];
    const Value gradient = slope - slope_scale * (offset[2] - offset[3]);
    const auto [numerator, denominator] = pair_gain(drive * delta, drive * gradient);
    const Value source = delta * numerator / (denominator + feedback * gain[3] * numerator);
    loss = peak(loss, denominator / numerator);

    stages<Value> current;
    for (unsigned i = 0; i < 4; ++i) {
      current[i] = offset[i] + gain[i] * source;
    }

    Value previous = source;
    for (unsigned i = 0; i < 4; ++i) {
      state[i] += 2 * g * (previous - current[i]);
      previous = current[i];
    }
    return current[tap];
  }
};

using point = oversampler_4x::point;

template <std::size_t n>
std::array<double, n> solve(
    ladder& filter, auto& sides, const std::array<point, n>& input
) noexcept {
  std::array<double, n> out;
  for (unsigned ch = 0; ch < n; ++ch) {
    const auto [x, slope] = input[ch];
    out[ch] = filter.step(sides[ch].circuit.state, x, slope);
  }
  return out;
}

#if defined(__clang__) || defined(__GNUC__)
// the two feedback solves are independent. pack matching capacitors
// for the same arithmetic at full precision in both channels.
std::array<double, 2> solve(
    ladder& filter, auto& sides, const std::array<point, 2>& input
) noexcept {
  auto& left = sides[0].circuit.state;
  auto& right = sides[1].circuit.state;
  stages<pair_value> state;
  for (unsigned i = 0; i < state.size(); ++i) {
    state[i] = pair_value{left[i], right[i]};
  }

  const pair_value x{input[0].value, input[1].value};
  const pair_value slope{input[0].slope, input[1].slope};
  const auto y = filter.step(state, x, slope);
  for (unsigned i = 0; i < state.size(); ++i) {
    left[i] = state[i][0];
    right[i] = state[i][1];
  }
  return {y[0], y[1]};
}
#endif

} // namespace

void transistor_state::run(
    const control_values& m,
    cutoff_motion pitch,
    filter_audio audio,
    filter_peaks& peaks,
    double idle_rate
) noexcept {
  ladder filter(m, pitch.base);
  const auto step = [&](const auto& points, std::optional<double> at) {
    if (at) {
      filter.tune(*at);
    }
    return solve(filter, sides, points);
  };
  const auto process = [&](const auto& input) { return oversample(*this, input, pitch, step); };

  const double gain = ladder_gain(m, filter.feedback);
  resonate(*this, audio, pitch, gain, m.mix() * .01, idle_rate, process);
  const double cells = (1 + 6 * filter.cell_peak) / (1 + filter.cell_peak);
  peaks.include({filter.loss * filter.loss - 1, cells * cells - 1});
}

std::complex<double> transistor_response(
    const control_values& m, double frequency, double cutoff
) noexcept {
  const double feedback = feedback_for(m);
  // there is no stable small-signal response at or above onset. display
  // the limiting peak at the pitch of the sustained note.
  const double k = feedback < 4 ? feedback : 3.999;
  const double g = std::tan(signal::pi * .25 * cutoff);
  return ladder_gain(m, feedback) * oversampler_4x::response(frequency, [&](double f) {
           return ladder_transfer(std::tan(signal::pi * f) / g, k, ladder_tap(m));
         });
}

} // namespace knf::dsp
