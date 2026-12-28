#include "knf/dsp/effects/edge.hpp"

namespace knf::dsp {
namespace {

double feedback_for(const control_values& m) noexcept {
  const double q = m.q() / catalog::resonance_onset;
  return q * (3 - q);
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
}

double edge_state::channel::step(const sampler::point& input, double g, double& peak) noexcept {
  auto& [first, second] = circuit.state;
  const auto x = input.value;
  const auto [centre, k, drive, high, clip] = current;

  const double h = g / (1 + g);
  const double band = h * (1 - h);
  const double low = (1 - h) * (1 - h);
  const double feed = (1 - high) * h * h + high * (1 - h);
  const double loop = k * band;
  const double phase = 2 * (1 - g * g) / (1 + g * g);
  const double width = 2.5 * (1 - g * g);
  const double base = 1 - loop;

  // both positions share the same two integrators. the high-pass
  // injects x at the output for a gentler bottom octave.
  const double open = first * band + second * low + feed * x;

  // predict the return at the resonant pitch only to estimate slew.
  // include the local ramp in the diode drive to round fast crossings.
  const double predicted = phase * previous - older;
  const double prior = second + high * (x - .5 * input.slope);
  const double speed = width * (open + loop * predicted - prior);

  // solve for the limited return at the instantaneous loop gain.
  // the open-circuit voltage would grow by 1 / base without clipping.
  const double power = drive * drive * (open * open + speed * speed);
  const double divisor = std::sqrt(base * base + power);
  const double limited = open / divisor;
  const double raw = open + loop * limited;
  const double loss = divisor - base;
  peak = std::max(peak, loss);

  older = previous;
  previous = limited;
  first += 2 * g * ((1 - high) * x - raw);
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
      m.clip() * .01
  };

  const double travel = 1 - std::exp(-2000 / rate);
  const auto process = [&]<std::size_t n>(
                           const std::array<double, n>& input, filter_mix balance
                       ) {
    // a side that slept starts at the target while its neighbour may
    // still be following an edit.
    for (unsigned ch = 0; ch < n; ++ch) {
      auto& side = sides[ch];
      if (!side.circuit.sleeping() && side.current != target) {
        side.current.approach(target, travel);
      }
    }

    std::array<double, n> peak{};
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
        out[ch] = side.step(points[ch], g, peak[ch]);
      }
      return out;
    };

    const auto result = oversample(*this, input, pitch, balance, step);
    for (unsigned ch = 0; ch < n; ++ch) {
      auto& side = sides[ch];
      // the output tap divides the same voltage drop between what is
      // heard directly and what only returns to the resonator.
      const double remaining = 1 + (1 - side.current.clip) * peak[ch];
      const double heard = (1 + peak[ch]) / remaining;
      peaks.include({heard * heard - 1, side.current.feedback ? remaining * remaining - 1 : 0});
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
  const double damping = 2 - feedback_for(m);
  // a self-sustaining tone has no linear response. approach onset from below.
  const double loss = damping > 0 ? damping : .001;
  const double g = tuning(cutoff).gain(0);
  const auto stage = [&](double f) {
    const double s = std::tan(signal::pi * f) / g;
    const auto numerator = m.type() ? complex{-s * s, s} : complex{1., 0};
    return numerator / complex{1 - s * s, loss * s};
  };
  return signal::gain(m.trim()) * oversampler_4x::response(frequency, stage);
}

} // namespace knf::dsp
