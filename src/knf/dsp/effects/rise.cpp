#include "knf/dsp/effects/rise.hpp"

namespace knf::dsp {
namespace {

constexpr double warp = signal::pi / rise_state::sampler::factor;
constexpr double maximum_lift = port(module_kind::rise, "lift")->maximum;

double rounded_span(double amount, double room) noexcept {
  return amount * room / std::sqrt(amount * amount + room * room);
}

struct lift_curve {
  double ratio;

  explicit lift_curve(double semitones) noexcept : ratio(std::exp2(semitones / 12) - 1) {}

  double limit(double cutoff) const noexcept {
    const double rise = cutoff * ratio;
    if (rise <= 0) {
      return cutoff;
    }

    // round the approach to the upper stop. a hard corner here folds
    // the sidebands of a fast cutoff driver back into the passband.
    return cutoff + rounded_span(rise, frequency_limit - cutoff);
  }
};

double damping(const control_values& m) noexcept {
  const double loss = 1 - m.q() * .01;
  return .125 + 1.5 * loss * loss;
}

double output(double band, double low) noexcept {
  // near resonance the taps are in quadrature. limiting their shared
  // energy preserves the sine where clipping its peaks would fold.
  constexpr double knee = 2 * 2;
  constexpr double ceiling = 4 * 4;
  const double energy = band * band + low * low;
  if (energy <= knee) {
    return low;
  }
  const double limited = knee + rounded_span(energy - knee, ceiling - knee);
  return low * std::sqrt(limited / energy);
}

struct stage {
  lift_curve lift;
  double loss{}, relief{}, threshold{};
  double base, travel;
  cutoff_range reached;

  stage(double semitones, double cutoff) noexcept : lift(semitones) {
    tune(cutoff);
  }

  void set_travel(double cutoff) noexcept {
    travel = std::tan(warp * lift.limit(cutoff)) - base;
  }

  void tune(double cutoff) noexcept {
    base = std::tan(warp * cutoff);
    set_travel(cutoff);
  }

  double step(const rise_state::sampler::point& input, double& band, double& low) noexcept {
    // sense the voltage across the loop. including the local slope
    // keeps fast input zero crossings from shutting the filter.
    const double x = input.value;
    const double delta = x - low;
    const double power =
        .5 * (x * x + delta * delta + band * band) + 4 * input.slope * input.slope;
    const double open = power / (power + threshold);
    const double g = base + travel * open;
    const double k = loss + relief * open * (2 - open);
    reached.include({g, g, k});

    // both integrators use the same g. at zero input the change in
    // stored energy is -4*g*k*mid², even under audio-rate modulation.
    const double mid = (band + g * delta) / (1 + g * (k + g));
    const double out = low + g * mid;
    band = 2 * mid - band;
    low = 2 * out - low;
    return output(mid, out);
  }
};

} // namespace

double rise_limit(double cutoff, double lift) noexcept {
  return lift_curve(lift).limit(cutoff);
}

void rise_state::run(
    const control_values& m,
    cutoff_motion pitch,
    filter_audio audio,
    cutoff_range& range,
    double rate,
    bool gated
) noexcept {
  // move the detector threshold so a strike still opens the filter immediately.
  threshold.set(.25 * .25 * signal::gain(-2 * m.sense()), rate);
  loss.set(damping(m), rate);
  lift.set(m.lift(), rate);
  const bool lifting = lift.moving();

  stage filter(m.lift(), pitch.base);
  using point = sampler::point;
  const auto step =
      [&]<std::size_t n>(const std::array<point, n>& points, std::optional<double> at) {
        if (at) {
          filter.tune(*at);
        }
        std::array<double, n> out{};
        for (unsigned ch = 0; ch < n; ++ch) {
          auto& circuit = sides[ch].circuit;
          if (!circuit.sleeping()) {
            auto& [band, low] = circuit.state;
            out[ch] = filter.step(points[ch], band, low);
          }
        }
        return out;
      };
  const auto process = [&](const auto& input, filter_mix balance) {
    filter.threshold = threshold.next();
    filter.loss = loss.next();
    const double semitones = lift.next();
    filter.relief = .75 * std::max(0., 1.25 - filter.loss) * (semitones / maximum_lift);

    if (lifting) {
      filter.lift = lift_curve(semitones);
      if (!pitch.connected()) {
        filter.set_travel(pitch.base);
      }
    }
    return oversample(*this, input, pitch, balance, step);
  };
  const filter_mix balance{signal::gain(m.trim()), m.mix() * .01, signal::switch_step(rate)};
  resonate(*this, audio, pitch, balance, gated ? 0 : rate, process);

  const auto [low, high, damping_at_peak] = filter.reached;
  if (high > 0) {
    range.include({std::atan(low) / warp, std::atan(high) / warp, damping_at_peak});
  }
}

std::complex<double> rise_response(
    const control_values& m, double frequency, double cutoff, double played
) noexcept {
  const double loss = played ? played : damping(m);
  const double g = std::tan(warp * cutoff);
  const auto response = [&](double f) {
    const double x = std::tan(signal::pi * f) / g;
    return 1. / std::complex<double>{1 - x * x, x * loss};
  };
  return signal::gain(m.trim()) * rise_state::sampler::response(frequency, response);
}

} // namespace knf::dsp
