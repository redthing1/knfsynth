#include "knf/dsp/effects/transistor.hpp"
#include "knf/dsp/effects/ladder.hpp"

namespace knf::dsp {
namespace {

// minimise the half-sample phase error up to .456 and .24 of each input rate.
constexpr std::array outer_taps{
    .0647659185227983,
    .2297913258793681,
    .4332904913203809,
    .6256371881087516,
    .7886337275313802,
    .9301085739792700
};
constexpr std::array inner_taps{.1349477896431418, .5796901410893522};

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

struct conductance {
  double numerator, denominator;
};

// average the differential pair over a local ramp with triangular weights.
// the second primitive is x * sqrt(x*x + 2.25) / 2. its divided difference
// below stays accurate even at zero level and zero slope.
conductance pair_gain(double x, double slope) noexcept {
  const double left = x - slope;
  const double right = x + slope;
  const double a = std::sqrt(2.25 + left * left);
  const double b = std::sqrt(2.25 + x * x);
  const double c = std::sqrt(2.25 + right * right);
  const double product = (a + b) * (b + c);
  return {3 * product + slope * slope - 4 * x * x, (a + c) * product};
}

using stages = std::array<double, 4>;

struct ladder {
  double feedback, drive, g, slope_scale;
  double scale, first, second;
  unsigned tap;
  double loss = 1, cell_peak = 0;

  ladder(const control_values& m, double cutoff) noexcept {
    feedback = feedback_for(m);
    drive = ladder_drive(m);
    const double cells = .2 + .01 * m.cells();
    g = integration_gain(cutoff, feedback, cells);
    slope_scale = feedback * 2 * g / (1 + g * g);
    scale = drive * drive * cells * cells / 15;
    first = 12 - 3 * g;
    second = 36 + 6 * g;
    tap = ladder_tap(m);
  }

  double step(stages& state, double input, double slope) noexcept {
    // one tangent per cell at its stored voltage. the [3/2] Padé current
    // s*(1+t)/(1+6t) keeps a positive slope even under extreme drive.
    stages offset, gain;
    for (unsigned i = 0; i < 4; ++i) {
      const double s = state[i];
      const double t = scale * s * s;
      cell_peak = std::max(cell_peak, t);
      const double inverse = 1 / (1 + g + t * (first + second * t));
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
    const double delta = input - feedback * offset[3];
    const double gradient = slope - slope_scale * (offset[2] - offset[3]);
    const auto [numerator, denominator] = pair_gain(drive * delta, drive * gradient);
    const double source = delta * numerator / (denominator + feedback * gain[3] * numerator);
    loss = std::max(loss, denominator / numerator);

    stages current;
    for (unsigned i = 0; i < 4; ++i) {
      current[i] = offset[i] + gain[i] * source;
    }

    double previous = source;
    for (unsigned i = 0; i < 4; ++i) {
      state[i] += 2 * g * (previous - current[i]);
      previous = current[i];
    }
    return current[tap];
  }
};

} // namespace

void transistor_state::run(
    const control_values& m,
    double cutoff,
    std::span<float> audio,
    filter_peaks& peaks,
    double idle_rate
) noexcept {
  ladder filter(m, cutoff);
  const auto step = [&](double next) {
    const double result = filter.step(circuit.state, centre, .5 * (next - prior));
    prior = centre;
    centre = next;
    return result;
  };
  const auto process = [&](double x) {
    return outer.process(outer_taps, x, [&](double y) {
      return inner.process(inner_taps, y, step);
    });
  };

  const double gain = ladder_gain(m, filter.feedback);
  circuit.run(audio, gain, m.mix() * .01, idle_rate, process, [this] { *this = {}; });
  const double cells = (1 + 6 * filter.cell_peak) / (1 + filter.cell_peak);
  peaks.include({filter.loss * filter.loss - 1, cells * cells - 1});
  outer.clear_tiny_values();
  inner.clear_tiny_values();
  clear_tiny(prior);
  clear_tiny(centre);
}

std::complex<double> transistor_response(
    const control_values& m, double frequency, double cutoff
) noexcept {
  const double feedback = feedback_for(m);
  // there is no stable small-signal response at or above onset. display
  // the limiting peak at the pitch of the sustained note.
  const double k = feedback < 4 ? feedback : 3.999;
  const double g = std::tan(signal::pi * .25 * cutoff);
  const auto core = [&](double f) {
    const auto delay = std::polar(1., -signal::tau * f);
    return delay * ladder_transfer(std::tan(signal::pi * f) / g, k, ladder_tap(m));
  };
  const auto inner = [&](double f) { return halfband_response(inner_taps, f, core); };
  return ladder_gain(m, feedback) * halfband_response(outer_taps, frequency, inner);
}

} // namespace knf::dsp
