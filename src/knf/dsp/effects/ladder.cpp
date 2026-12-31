#include "knf/dsp/effects/ladder.hpp"
#include "knf/dsp/effects/driven_ladder.hpp"

namespace knf::dsp {
namespace {

double feedback_for(const control_values& settings) noexcept {
  return 3.86 * std::pow(settings.q() * .01, 1.55);
}

struct ladder {
  driven_ladder::input_pair input;
  ladder_output output;
  ladder_bass bass;
  double h{}, h2{}, h3{}, fourth{}, slope_scale{}, feedback{};

  void tune(double cutoff) noexcept {
    const double g = std::tan(signal::pi * .25 * cutoff);
    h = g / (1 + g);
    h2 = h * h;
    h3 = h2 * h;
    fourth = h2 * h2;
    slope_scale = 2 * g / (1 + g * g);
    bass.tune(g);
  }

  template <typename Value>
  Value step(std::span<Value, 4> state, Value x, Value slope, Value curvature) noexcept {
    auto& a = state[0];
    auto& b = state[1];
    auto& c = state[2];
    auto& d = state[3];
    // each pole is its stored contribution plus one power of h times
    // the input. solve the loop once, then update all four in parallel.
    const Value first = (1 - h) * a;
    const Value second = (1 - h) * b + h * first;
    const Value charge = (1 - h) * (c + h * b) + h2 * first;
    const Value history = (1 - h) * (d + h * c) + h2 * second;
    slope = input.slope(x, slope, curvature, .625, .15625);
    const Value delta = x - feedback * history;
    const Value gradient = slope - feedback * slope_scale * (charge - history);
    const Value source = input.excite(delta, gradient, Value{} + feedback * fourth);

    const Value p1 = first + h * source;
    const Value p2 = second + h2 * source;
    const Value p3 = charge + h3 * source;
    const Value p4 = history + fourth * source;
    a = 2. * p1 - a;
    b = 2. * p2 - b;
    c = 2. * p3 - c;
    d = 2. * p4 - d;
    return output.buffered(p2, p3, p4);
  }
};

} // namespace

void ladder_state::run(
    const control_values& settings,
    cutoff_motion pitch,
    filter_audio audio,
    double& peak,
    double rate
) noexcept {
  ladder filter;
  filter.tune(pitch.base);
  motion.set(settings, feedback_for(settings), rate);
  const auto step = [&](const auto& points, std::optional<double> at) {
    if (at) {
      filter.tune(*at);
    }
    return filter.bass.apply(sides, driven_ladder::solve<4>(filter, sides, points));
  };

  const driven_ladder::input_gain level(settings, rate);
  const auto process = [&](const auto& input, filter_mix balance) {
    const auto control = motion.next(balance.gain);
    balance.gain = control.gain;
    filter.feedback = control.loop;
    filter.output = {control.tap, control.loop};
    filter.bass.set(control.balance);
    for (unsigned i = 0; i < input.size(); ++i) {
      level.approach(sides[i]);
    }
    return oversample(*this, input, pitch, balance, step);
  };
  resonate(*this, audio, pitch, settings, rate, true, process);
  peak = std::max(peak, filter.input.loss());
}

std::complex<double> ladder_response(
    const control_values& settings, double normalized, double at
) noexcept {
  return buffered_response(settings, normalized, at, feedback_for(settings));
}

std::complex<double> buffered_response(
    const control_values& settings, double normalized, double at, double feedback
) noexcept {
  // show a sustained note from the stable side of the resonant peak.
  const double loop = feedback < 4 ? feedback : 3.999;
  const double g = std::tan(signal::pi * .25 * at);
  const ladder_output output(settings.poles(), feedback);
  return ladder_gain(settings, feedback) * oversampler_4x::response(normalized, [&](double f) {
           const double ratio = std::tan(signal::pi * f) / g;
           return ladder_bass::response(settings, feedback, ratio) *
                  ladder_transfer(ratio, loop, output);
         });
}

} // namespace knf::dsp
