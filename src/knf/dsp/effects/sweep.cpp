#include "knf/dsp/effects/sweep.hpp"
#include "knf/dsp/signal.hpp"

namespace knf::dsp {
namespace {

using complex = std::complex<double>;

// two allpass paths approximate half a sample of relative delay.
// coefficients fitted for the passband up to .445 of the host rate.
constexpr std::array taps{
    .113731233425643, .373455774804628, .646202196588545, .883324917086534
};

struct shape {
  double g, damping, trim;
  double low, band, high;

  shape(const control_values& m, double cutoff) noexcept {
    g = std::tan(signal::pi * .5 * cutoff);
    const double q = (catalog::resonance_onset - m.q()) * .01;
    damping = q * (.6 + 1.6 * q * q);
    trim = signal::gain(m.trim());

    // the centre can range from a notch (low + high) to pure bandpass.
    const double t = m.morph() * .02;
    band = (1 - std::abs(t - 1)) * m.band() * .01;
    low = std::min(1., 2 - t) - band;
    high = std::min(1., t) - band;
  }

  complex response(double x, double y) const noexcept {
    // at self-oscillation there is no stable linear response. show the
    // narrow peak just before onset rather than dividing by zero.
    const double loss = damping > 0 ? damping : .001;
    return complex{low * y * y - high * x * x, band * x * y} /
           complex{y * y - x * x, loss * x * y};
  }
};

// changing drive and cutoff together can expose a large derivative at
// the high-pass tap. bend the output into soft rails before decimation.
double rail(double value) noexcept {
  const double magnitude = std::min(4., std::abs(value));
  const double excess = std::max(0., magnitude - 3);
  return std::copysign(magnitude - .5 * excess * excess, value);
}

struct loop {
  const shape& mix;
  double a, h, inverse_g, g, drive;
  double direct, stored;
  double peak = 1;

  loop(const shape& s, double push) noexcept : mix(s) {
    drive = .23 * signal::gain(push);
    tune(mix.g);
  }

  void tune(double tangent) noexcept {
    g = tangent;
    a = 1 / (1 + g * (g + mix.damping));
    h = g * a;
    inverse_g = 1 / g;

    // near nyquist, measure the two integrators in quadrature so the
    // damping follows energy without generating bright folded harmonics.
    const double scale = 1 / (1 + g * g);
    const double cosine = (1 - g * g) * scale;
    const double fourth = cosine * cosine * cosine * cosine;
    const double weight = fourth * fourth;
    direct = weight * drive * drive;
    stored = (1 - weight) * scale * drive * drive;
  }

  double step(double input, double& first, double& second, double& power) noexcept {
    const double free_band = a * (first + g * (input - second));
    power += .18 * (first * first + second * second - power);
    const double energy = direct * free_band * free_band + stored * power;

    // the positive root of ratio*(ratio - 1) = h*loss is the implicit
    // feedback solution. extra damping can only remove energy.
    constexpr double knee = .11;
    const double loss = std::sqrt(knee * knee + energy) - knee;
    const double ratio = .5 * (1 + std::sqrt(1 + 4 * h * loss));
    peak = std::max(peak, ratio);

    const double band = free_band / ratio;
    const double low = second + g * band;
    const double high = (band - first) * inverse_g;
    first = 2 * band - first;
    second = 2 * low - second;
    return rail(mix.low * low + mix.band * band + mix.high * high);
  }
};

} // namespace

void sweep_state::run(
    const control_values& m,
    cutoff_motion pitch,
    std::span<float> audio,
    double& peak,
    double idle_rate
) noexcept {
  const shape mix(m, pitch.base);
  loop filter(mix, m.push());
  auto& [band, low] = circuit.state;
  const auto process = [&](double x) {
    const auto step = [&](double y) { return filter.step(y, band, low, power); };
    if (!pitch.connected()) {
      return oversample.process(taps, x, step);
    }
    const auto movement = modulator.up(taps, pitch.next());
    unsigned i = 0;
    return oversample.process(taps, x, [&](double y) {
      filter.tune(std::tan(signal::pi * .5 * pitch.tune(movement[i++])));
      return step(y);
    });
  };

  circuit.run(audio, mix.trim, m.mix() * .01, idle_rate, process, [this] { *this = {}; });
  peak = std::max(peak, filter.peak * filter.peak - 1);
  oversample.clear_tiny_values();
  modulator.clear_tiny_values();
  clear_tiny(power);
}

complex sweep_response(const control_values& m, double frequency, double cutoff) noexcept {
  const shape mix(m, cutoff);
  return mix.trim * halfband_response(taps, frequency, [&](double f) {
           return mix.response(std::tan(signal::pi * f), mix.g);
         });
}

} // namespace knf::dsp
