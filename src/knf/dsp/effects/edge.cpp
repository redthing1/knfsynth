#include "knf/dsp/effects/edge.hpp"

namespace knf::dsp {
namespace {

double feedback_for(const control_values& m) noexcept {
  const double q = m.q() / catalog::resonance_onset;
  return q * (3 - q);
}

// the second stage draws current from the first. onset moves from 2
// to 2 + load, so scale the return to keep it at the same knob position.
double feedback_scale(double load) noexcept {
  return 1 + .5 * load;
}

struct tuning {
  double tangent, low;

  explicit tuning(double cutoff) noexcept {
    tangent = std::tan(signal::pi * .25 * cutoff);
    low = 1 - signal::smoothstep(signal::unit(7 * cutoff * cutoff));
  }

  double gain(double feedback) const noexcept {
    // weak nonlinear damping shifts the steady pitch down with the square
    // of the excess feedback. the slope compensation reduces it on high notes.
    const double excess = std::max(0., feedback - 2);
    return tangent * (1 + .058 * excess * excess * low);
  }
};

} // namespace

void edge_state::controls::approach(const controls& target, double amount) noexcept {
  // after silence the first excitation must see the new settings immediately.
  if (!g) {
    *this = target;
    return;
  }

  using signal::smooth;
  smooth(g, target.g, amount);
  smooth(feedback, target.feedback, amount);
  smooth(drive, target.drive, amount);
  smooth(high, target.high, amount);
  smooth(clip, target.clip, amount);
  smooth(load, target.load, amount);
}

double edge_state::channel::step(
    const sampler::point& input, double g, double recovery, losses& peak
) noexcept {
  auto& [first, second] = circuit.state;
  const auto x = input.value;
  const auto [centre, feedback, drive, high, clip, load] = current;
  const double k = feedback * feedback_scale(load);

  const double phase = 2 * (1 - g * g) / (1 + g * g);
  const double width = 2.5 * (1 - g * g);

  // both positions share the same two integrators. the high-pass
  // injects x at the output for a gentler bottom octave.
  const double rest = second + high * x;
  const double source = (1 - high) * x;
  const double predicted = phase * previous - older;
  double open, loop;
  double first_rate = g, drain = 0;

  if (load) {
    // the bridge shares a finite bias current. estimate demand from
    // the interstage current and voltage across the pair, in quadrature
    // at resonance. use the previous charge for this substep.
    const double between = first - second - rest;
    const double across = source - rest;
    const double flow = (between + g * across + k * predicted) / (1 + g * (2 + load + g));
    const double drop = across - g * flow;
    const double scale = drive * load;
    const double compression = scale * scale * bias;
    bias += recovery * (.5 * (flow * flow + drop * drop) - bias);
    peak.bridge = std::max(peak.bridge, compression);

    // the two rates move to g*r and g/r. this limits the second
    // current without detuning a sustained note. solve both capacitors
    // together, including the current flowing back into the first.
    const double r = std::sqrt(1 + compression);
    first_rate = g * r;
    drain = load + compression;
    const double coupled = g / (r * (1 + g * g) + g * (2 + drain));
    open = rest + coupled * (between + first_rate * across);
    loop = k * coupled;
  } else {
    // buffered stages have equal poles and no shared charge.
    bias = 0;
    const double h = g / (1 + g);
    const double band = h * (1 - h);
    const double low = (1 - h) * (1 - h);
    const double feed = (1 - high) * h * h + high * (1 - h);
    open = first * band + second * low + feed * x;
    loop = k * band;
  }

  // include the local ramp in the diode drive to round fast crossings.
  const double prior = second + high * (x - .5 * input.slope);
  const double slope = width * (open + loop * predicted - prior);

  // solve for the limited return at the instantaneous loop gain.
  // the open-circuit voltage would grow by 1 / base without clipping.
  const double base = 1 - loop;
  const double power = drive * drive * (open * open + slope * slope);
  const double divisor = std::sqrt(base * base + power);
  const double limited = open / divisor;
  const double raw = open + loop * limited;
  const double loss = divisor - base;
  peak.limiter = std::max(peak.limiter, loss);

  older = previous;
  previous = limited;
  first += 2 * (first_rate * (source - raw) - drain * (raw - rest));
  second = 2 * (raw - high * x) - second;

  // keep headroom for the raw tap if a hot upstream mix hits the rails.
  const double tap = limited * (1 + (1 - clip) * loss);
  return 8 * signal::protect(.125 * tap);
}

void edge_state::run(
    const control_values& m,
    cutoff_motion pitch,
    filter_audio audio,
    filter_peaks& peaks,
    double rate,
    bool gated
) noexcept {
  const double feedback = feedback_for(m);
  const controls target{
      tuning(pitch.base).gain(feedback),
      feedback,
      .4 * signal::gain(m.push()),
      m.type(),
      m.clip() * .01,
      m.load() * .01
  };

  const double travel = 1 - std::exp(-2000 / rate);
  const double recovery = 1 - std::exp(-1000 / (sampler::factor * rate));
  const auto process = [&]<std::size_t n>(const std::array<double, n>& input, filter_mix mix) {
    // a side that slept starts at the target while its neighbour may
    // still be following an edit.
    for (unsigned ch = 0; ch < n; ++ch) {
      auto& side = sides[ch];
      if (!side.circuit.sleeping() && side.current != target) {
        side.current.approach(target, travel);
      }
    }

    std::array<losses, n> peak{};
    const auto step = [&](const auto& points, std::optional<double> at) {
      const auto pitch_gain = at ? std::optional{tuning(*at)} : std::nullopt;
      std::array<double, n> out;
      for (unsigned ch = 0; ch < n; ++ch) {
        auto& side = sides[ch];
        const auto& held = side.current;
        // slew the knob without smoothing the oscillator driving it.
        double g = held.g;
        if (pitch_gain) {
          g = std::min(.38, pitch_gain->gain(held.feedback) * (held.g / target.g));
        }
        out[ch] = side.step(points[ch], g, recovery, peak[ch]);
      }
      return out;
    };

    const auto result = oversample(*this, input, pitch, mix, step);
    for (unsigned ch = 0; ch < n; ++ch) {
      auto& side = sides[ch];
      // the output tap divides the same voltage drop between what is
      // heard directly and what only returns to the resonator.
      const auto [limiter, bridge] = peak[ch];
      const double remaining = 1 + (1 - side.current.clip) * limiter;
      const double heard = (1 + limiter) / remaining;
      const double loop = side.current.feedback ? remaining * remaining - 1 : 0;
      peaks.include({heard * heard - 1, std::max(bridge, loop)});
    }
    return result;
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
}

std::complex<double> edge_response(
    const control_values& m, double frequency, double cutoff
) noexcept {
  using complex = std::complex<double>;
  const double load = m.load() * .01;
  const double damping = (2 - feedback_for(m)) * feedback_scale(load);
  // a self-sustaining tone has no linear response. approach onset from below.
  const double loss = damping > 0 ? damping : .001;
  const double g = tuning(cutoff).gain(0);
  const auto stage = [&](double f) {
    const double s = std::tan(signal::pi * f) / g;
    const auto numerator = m.type() ? complex{-s * s, s * (1 + load)} : complex{1., 0};
    return numerator / complex{1 - s * s, loss * s};
  };
  return signal::gain(m.trim()) * oversampler_4x::response(frequency, stage);
}

} // namespace knf::dsp
