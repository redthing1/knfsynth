#include "knf/dsp/effects/sweep.hpp"
#include "knf/dsp/signal.hpp"

namespace knf::dsp {
namespace {

using complex = std::complex<double>;

struct shape {
  double damping, trim, drive;
  double low, band, high;

  explicit shape(const control_values& m) noexcept : trim(signal::gain(m.trim())) {
    set(m.q(), .23 * signal::gain(m.push()), m.morph(), m.band());
  }

  void set(double resonance, double gain, double morph, double centre) noexcept {
    const double q = (catalog::resonance_onset - resonance) * .01;
    damping = q * (.6 + 1.6 * q * q);
    drive = gain;

    // the centre can range from a notch (low + high) to pure bandpass.
    const double t = morph * .02;
    band = (1 - std::abs(t - 1)) * centre * .01;
    low = std::min(1., 2 - t) - band;
    high = std::min(1., t) - band;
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
  double g, inverse_g, a, b, h;
  double slope, band_gain, high_gain;
  double direct, stored;
  double peak = 1;

  loop(const shape& s, double cutoff) noexcept : mix(s) {
    tune(cutoff);
  }

  void tune(double cutoff) noexcept {
    g = std::tan(signal::pi * .25 * cutoff);
    reshape();
  }

  void reshape() noexcept {
    const double scale = 1 / (1 + g * g);

    // at the corner the frequency warp at 4x is cos(2 atan g) times
    // as steep as at 2x. scale damping and the resonant taps together
    // to preserve peak height, width and notch depth while keeping dc.
    slope = (1 - g * g) * scale;
    band_gain = slope * mix.band;
    high_gain = mix.low + slope * (mix.high - mix.low);
    a = 1 / (1 + g * (g + mix.damping * slope));
    b = g * a;
    h = b * slope;
    inverse_g = 1 / g;

    // near nyquist, measure the two integrators in quadrature so the
    // damping follows energy without generating bright folded harmonics.
    const double cosine = 2 * slope * slope - 1;
    const double fourth = cosine * cosine * cosine * cosine;
    const double weight = fourth * fourth;
    const double drive = mix.drive * slope;
    direct = weight * drive * drive;
    stored = (1 - weight) * scale * drive * drive;
  }

  complex response(double frequency) const noexcept {
    // at self-oscillation the steady response is undefined. draw the
    // narrow peak just before onset.
    const double loss = slope * (mix.damping > 0 ? mix.damping : .001);
    const double x = std::tan(signal::pi * frequency);
    return complex{mix.low * g * g - high_gain * x * x, band_gain * x * g} /
           complex{g * g - x * x, loss * x * g};
  }

  double step(double input, double& first, double& second, double& power) noexcept {
    const double free_band = a * first + b * (input - second);

    // preserve the power decay time at four updates per host sample.
    const double retain = std::sqrt(.82);
    power = retain * power + (1 - retain) * (first * first + second * second);
    const double energy = direct * (free_band * free_band) + stored * power;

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
    second += 2 * g * band;
    return rail(mix.low * low + band_gain * band + high_gain * high);
  }
};

} // namespace

void sweep_state::run(
    const control_values& m,
    cutoff_motion pitch,
    filter_audio audio,
    double& peak,
    double rate,
    bool gated
) noexcept {
  shape mix(m);
  resonance.set(m.q(), rate);
  drive.set(mix.drive, rate);
  morph.set(m.morph(), rate);
  centre.set(m.band(), rate);
  const bool moving = resonance.moving() || drive.moving() || morph.moving() || centre.moving();

  loop filter(mix, pitch.base);
  using point = sampler::point;
  const auto step =
      [&]<std::size_t n>(const std::array<point, n>& points, std::optional<double> at) {
        if (at) {
          filter.tune(*at);
        }
        std::array<double, n> out;
        for (unsigned ch = 0; ch < n; ++ch) {
          auto& [band, low] = sides[ch].circuit.state;
          out[ch] = filter.step(points[ch].value, band, low, sides[ch].power);
        }
        return out;
      };
  const auto process = [&](const auto& input, filter_mix balance) {
    // pass through the chosen centre even on a single low-to-high edit.
    const double q = resonance.next();
    const double gain = drive.next();
    const double position = morph.next();
    const double band = centre.next();
    if (moving) {
      mix.set(q, gain, position, band);
      if (!pitch.connected()) {
        filter.reshape();
      }
    }
    return oversample(*this, input, pitch, balance, step);
  };

  const filter_mix balance{mix.trim, m.mix() * .01, signal::switch_step(rate)};
  resonate(*this, audio, pitch, balance, gated ? 0 : rate, process);
  peak = std::max(peak, filter.peak * filter.peak - 1);
}

complex sweep_response(const control_values& m, double frequency, double cutoff) noexcept {
  const shape mix(m);
  const loop filter(mix, cutoff);
  const auto stage = [&](double f) { return filter.response(f); };
  return mix.trim * sweep_state::sampler::response(frequency, stage);
}

} // namespace knf::dsp
