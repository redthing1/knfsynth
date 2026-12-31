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

double bias_for(const control_values& m) noexcept {
  // the limit ratio reaches sqrt(1.8 / .2) = 3:1 without opening the loop.
  return m.clip() || m.q() ? .008 * m.bias() : 0;
}

double recovery_at(double rate) noexcept {
  return 1 - std::exp(-1000 / (oversampler_4x::factor * rate));
}

// relax the output twenty times slower than the bridge.
constexpr double discharge = 1. / 20;

// ease out over the middle five percent so neutral keeps its bass response.
double coupling(double bias) noexcept {
  return signal::smoothstep(signal::unit(std::abs(bias) * 25));
}

struct tuning {
  double tangent, low;

  explicit tuning(double cutoff) noexcept {
    tangent = std::tan(signal::pi * .25 * cutoff);
    low = 1 - signal::smoothstep(signal::unit(7 * cutoff * cutoff));
  }

  double gain(double feedback, double bias) const noexcept {
    // weak nonlinear damping shifts the steady pitch down with the square
    // of the excess feedback. the slope compensation reduces it on high notes.
    const double excess = std::max(0., feedback - 2);
    const double clean = .058 * excess * excess * low;
    const double asymmetry = bias * excess;
    return tangent * (1 + clean + .14 * asymmetry * asymmetry * (1 + low));
  }
};

} // namespace

void edge_state::controls::approach(const controls& target, double amount) noexcept {
  // after silence the first excitation must see the new settings immediately.
  if (!drive) {
    *this = target;
    return;
  }

  using signal::smooth;
  smooth(feedback, target.feedback, amount);
  smooth(drive, target.drive, amount);
  smooth(high, target.high, amount);
  smooth(clip, target.clip, amount);
  smooth(load, target.load, amount);
  smooth(bias, target.bias, amount);
}

double edge_state::channel::step(
    const sampler::point& input, double g, double recovery, losses& peak
) noexcept {
  auto& [first, second, offset] = circuit.state;
  const auto x = input.value;
  const auto [feedback, drive, high, clip, load, bias] = current;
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
    const double compression = scale * scale * charge;
    charge += recovery * (.5 * (flow * flow + drop * drop) - charge);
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
    charge = 0;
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
  double energy = open * open + slope * slope;
  if (bias) {
    // split headroom between polarities. the slope smooths the handover
    // on a fast crossing and keeps the loss positive at either extreme.
    energy += bias * open * std::sqrt(energy);
  }
  const double power = drive * drive * energy;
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
  if (bias || offset) {
    // the loaded bridge can rectify too. couple after both stages.
    offset += discharge * recovery * (coupling(bias) * tap - offset);
  }
  return 8 * signal::protect(.125 * (tap - offset));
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
  tuning clock(pitch.base);
  const controls target{
      feedback,
      .4 * signal::gain(m.push()),
      m.type(),
      m.clip() * .01,
      m.load() * .01,
      bias_for(m)
  };

  const double travel = 1 - std::exp(-2000 / rate);
  const double recovery = recovery_at(rate);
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
      if (at) {
        clock = tuning(*at);
      }
      std::array<double, n> out;
      for (unsigned ch = 0; ch < n; ++ch) {
        auto& side = sides[ch];
        const auto& held = side.current;
        const double g = clock.gain(held.feedback, held.bias);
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
  resonate(*this, audio, pitch, m, rate, gated, process);
}

std::complex<double> edge_response(
    const control_values& m, double frequency, double cutoff, double rate
) noexcept {
  using complex = std::complex<double>;
  const double load = m.load() * .01;
  const double damping = (2 - feedback_for(m)) * feedback_scale(load);
  // a self-sustaining tone has no linear response. approach onset from below.
  const double loss = damping > 0 ? damping : .001;
  const double g = tuning(cutoff).tangent;
  const double amount = coupling(bias_for(m));
  const double step = amount ? discharge * recovery_at(rate) : 0;
  const auto stage = [&](double f) {
    const double s = std::tan(signal::pi * f) / g;
    const auto numerator = m.type() ? complex{-s * s, s * (1 + load)} : complex{1., 0};
    const auto linear = numerator / complex{1 - s * s, loss * s};
    if (!amount) {
      return linear;
    }
    const auto z = std::polar(1., -signal::tau * f);
    return linear * (1. - amount * step / (1. - (1. - step) * z));
  };
  return signal::gain(m.trim()) * oversampler_4x::response(frequency, stage);
}

} // namespace knf::dsp
