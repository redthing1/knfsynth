#include "knf/dsp/effects/sweep.hpp"
#include "knf/dsp/signal.hpp"

namespace knf::dsp {
namespace {

using complex = std::complex<double>;

// two allpass paths approximate half a sample of relative delay.
// coefficients fitted for the passband up to .445 of the host rate.
constexpr std::array halfband{
    .113731233425643, .373455774804628, .646202196588545, .883324917086534
};
using memory = std::array<double, halfband.size()>;

double phase(memory& state, unsigned side, double input) noexcept {
  for (unsigned i = side; i < halfband.size(); i += 2) {
    const double output = state[i] + halfband[i] * input;
    state[i] = input - halfband[i] * output;
    input = output;
  }
  return input;
}

complex phase_response(unsigned side, complex delay) noexcept {
  complex result = 1;
  for (unsigned i = side; i < halfband.size(); i += 2) {
    result *= (halfband[i] + delay) / (1. + halfband[i] * delay);
  }
  return result;
}

struct shape {
  double g, damping, trim;
  double low, band, high;

  shape(const control_values& m, double cutoff) noexcept {
    g = std::tan(signal::pi * .5 * cutoff);
    const double q = (90 - m.q()) * .01;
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
  double a, h, inverse_g;
  double direct, stored;
  double peak = 1;

  loop(const shape& s, double push) noexcept : mix(s) {
    const double g = mix.g;
    a = 1 / (1 + g * (g + mix.damping));
    h = g * a;
    inverse_g = 1 / g;

    // near nyquist, measure the two integrators in quadrature so the
    // damping follows energy without generating bright folded harmonics.
    const double drive = .23 * signal::gain(push);
    const double scale = 1 / (1 + g * g);
    const double cosine = (1 - g * g) * scale;
    const double fourth = cosine * cosine * cosine * cosine;
    const double weight = fourth * fourth;
    direct = weight * drive * drive;
    stored = (1 - weight) * scale * drive * drive;
  }

  double step(double input, double& first, double& second, double& power) noexcept {
    const double free_band = a * (first + mix.g * (input - second));
    power += .18 * (first * first + second * second - power);
    const double energy = direct * free_band * free_band + stored * power;

    // the positive root of ratio*(ratio - 1) = h*loss is the implicit
    // feedback solution. extra damping can only remove energy.
    constexpr double knee = .11;
    const double loss = std::sqrt(knee * knee + energy) - knee;
    const double ratio = .5 * (1 + std::sqrt(1 + 4 * h * loss));
    peak = std::max(peak, ratio);

    const double band = free_band / ratio;
    const double low = second + mix.g * band;
    const double high = (band - first) * inverse_g;
    first = 2 * band - first;
    second = 2 * low - second;
    return rail(mix.low * low + mix.band * band + mix.high * high);
  }
};

} // namespace

void sweep_state::run(
    const control_values& m,
    double cutoff,
    std::span<float> audio,
    double& peak,
    double idle_rate
) noexcept {
  const shape mix(m, cutoff);
  loop filter(mix, m.push());
  const double wet = m.mix() * .01;
  const auto hold = unsigned(idle_rate * .04);
  const auto stop = unsigned(idle_rate * tail_ms * .001);

  for (auto& sample : audio) {
    const double input = sample;
    quiet = stop && std::abs(input) < 1e-7 ? quiet + 1 : 0;
    if (stop && quiet >= stop) {
      if (quiet == stop) {
        *this = {};
      }
      quiet = stop;
      sample = float((1 - wet) * input);
      continue;
    }

    const double prior_band = band;
    const double prior_low = low;
    const double first = filter.step(phase(up, 0, input), band, low, power);
    const double second = filter.step(phase(up, 1, input), band, low, power);
    const double output = .5 * (phase(down, 1, first) + phase(down, 0, second));
    sample = float(input + wet * (mix.trim * output - input));

    if (quiet > hold) {
      // end the oscillation without muting a new attack or reviving a
      // hidden oscillator when input returns halfway through the fade.
      const double before = prior_band * prior_band + prior_low * prior_low;
      const double after = band * band + low * low;
      const double limit = after > before ? std::sqrt(before / after) : 1;
      const double release = limit * (1 - 660 / idle_rate);
      band *= release;
      low *= release;
    }
  }
  peak = std::max(peak, filter.peak * filter.peak - 1);

  // an impulse leaves tiny allpass limit cycles on hosts that preserve
  // subnormals. clear them per block below the range of a float input.
  const auto quieten = [](double& value) {
    if (std::abs(value) < 1e-60) {
      value = 0;
    }
  };
  for (unsigned i = 0; i < up.size(); ++i) {
    quieten(up[i]);
    quieten(down[i]);
  }
  quieten(band);
  quieten(low);
  quieten(power);
}

complex sweep_response(const control_values& m, double frequency, double cutoff) noexcept {
  const shape mix(m, cutoff);
  const double angle = signal::pi * frequency;
  const auto step = std::polar(1., angle);
  const auto delay = 1. / (step * step);
  const auto a = phase_response(0, delay) * step;
  const auto b = phase_response(1, delay);

  // include both bands of the 2x path, and its phase against the dry input.
  const auto base = b + a;
  const auto image = b - a;
  const double x = std::tan(.5 * angle);
  return .25 * mix.trim / step *
         (base * base * mix.response(x, mix.g) - image * image * mix.response(-1, x * mix.g));
}

} // namespace knf::dsp
