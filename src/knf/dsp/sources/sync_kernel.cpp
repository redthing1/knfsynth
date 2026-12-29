#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/sync.hpp"

#include <complex>

namespace knf::dsp {
namespace {

using complex = std::complex<double>;
constexpr unsigned taps = sync_filter::taps;
constexpr unsigned density = 32;
constexpr unsigned radius = sync_filter::radius;
constexpr unsigned count = 2 * radius + 1;
constexpr double spacing = sync_filter::spacing;

// tools/design_sync.py fits this causal lowpass within .07 dB to .38 cycles
// per sample with 100 dB rejection above nyquist. use one continuous kernel
// for the sampled signal and for the onset between samples.
double impulse(double sample) noexcept {
  constexpr std::array<complex, taps / 2 - 1> series{{
      {+0.05180112326436542, -0.03504141794546118},
      {+0.02290782852687427, -0.05811373810094447},
      {-0.01461831164491876, -0.06066632046850432},
      {-0.04750340712979842, -0.04046846500315093},
      {-0.06239314883351409, -0.003386692753709524},
      {-0.05068263071201033, +0.03674222707620262},
      {-0.01373259279801508, +0.06113534261615999},
      {+0.03319914449848499, +0.05306632191087798},
      {+0.06174831242730806, +0.009359383561367464},
      {+0.04223117252266006, -0.04592654925834922},
      {-0.02493812413507237, -0.05731210750691812},
      {-0.05959623354011326, +0.01964218743041912},
      {+0.03405599176248709, +0.0271688750570894},
      {-0.003647701758267195, -0.01115437775307358},
      {-8.142245047039476e-05, +0.0007821457302856663},
  }};
  double value = 1. / taps;
  const complex turn = std::polar(1., signal::tau * sample / taps);
  complex phase = 1;
  for (const auto term : series) {
    phase *= turn;
    value += (phase * term).real();
  }
  return value;
}

// fit the onset of a tone from equally spaced waveform probes. the
// interpolation polynomial uses z = exp(i * tau * frequency * spacing).
// conjugate symmetry lets the table store real weights.
constexpr std::array<double, radius + 1> frequencies{0, .09, .18, .27, .34, .395, .44, .466};
using stencil = std::array<complex, count>;

stencil interpolation(double frequency) noexcept {
  const auto at = [](double f) { return std::polar(1., signal::tau * f * spacing); };
  const complex z = at(frequency);
  stencil terms{};
  terms[0] = std::polar(frequency ? 2. : 1., signal::tau * frequency * spacing * radius);
  unsigned n = 0;
  for (int j = -int(radius); j <= int(radius); ++j) {
    const double f = j < 0 ? -frequencies[unsigned(-j)] : frequencies[unsigned(j)];
    if (f == frequency) {
      continue;
    }
    const complex root = at(f);
    const complex scale = 1. / (z - root);
    for (unsigned k = ++n; k > 0; --k) {
      terms[k] = (terms[k - 1] - root * terms[k]) * scale;
    }
    terms[0] *= -root * scale;
  }
  return terms;
}

struct sync_kernel {
  using correction = std::array<sync_filter::block, count>;
  sync_filter::block fir{};
  std::array<correction, density + 1> table{};
};

// the doubled path samples the same filter at half intervals. a reset
// can fall on either side of the extra sample, giving two correction tables.
template <unsigned factor> struct reset_bank {
  std::array<sync_kernel, factor> phases;

  reset_bank() noexcept {
    struct tone {
      stencil weights;
      complex step, residual{};
    };

    std::array<tone, frequencies.size()> basis;
    for (unsigned k = 0; k < basis.size(); ++k) {
      const double f = frequencies[k];
      basis[k] = {interpolation(f), std::polar(1., signal::pi * f / density)};
    }

    const auto sample = [](double t) { return impulse(t / factor) / factor; };
    double start = 0;
    for (unsigned slot = 0; slot < taps * factor; ++slot) {
      auto& phase = phases[slot % factor];
      const auto j = slot / factor;
      // each incoming sample already contributes the discrete convolution.
      phase.fir[j] = float(start);
      for (auto& mode : basis) {
        mode.residual -= start;
      }

      for (unsigned i = 0; i <= density; ++i) {
        for (unsigned p = 0; p < count; ++p) {
          double total = 0;
          for (const auto& mode : basis) {
            total += (mode.residual * mode.weights[p]).real();
          }
          phase.table[i][p][j] = float(total);
        }
        if (i == density) {
          break;
        }

        // integrate the continuous onset over the subinterval with
        // simpson's rule. no waveform or host sample rate is baked in.
        const double mid = sample(slot + (i + .5) / density);
        const double end = sample(slot + (i + 1.) / density);
        constexpr double k = 1. / (6 * density);
        for (auto& mode : basis) {
          const auto partial = mode.step * (mode.residual + start * k) + mid * (4 * k);
          mode.residual = mode.step * partial + end * k;
        }
        start = end;
      }
    }
  }
};

const reset_bank<1> single;
const reset_bank<2> paired;

} // namespace

float sync_filter::process(float sample) noexcept {
  const float result = line.front();
  for (unsigned i = 1; i < taps; ++i) {
    line[i - 1] = line[i] + sample * single.phases[0].fir[i];
  }
  line.back() = 0;
  return output(result, sample);
}

float sync_filter::push(float sample, float midpoint) noexcept {
  mix = std::min(mix + 1, taps);
  const float result = line.front();
  const auto& [even, odd] = paired.phases;
  for (unsigned i = 1; i < taps; ++i) {
    line[i - 1] = line[i] + sample * even.fir[i] + midpoint * odd.fir[i - 1];
  }
  line.back() = midpoint * odd.fir.back();
  return output(result, sample);
}

float sync_filter::output(float result, float sample) noexcept {
  // a reset can repeat just one side of a wave. reject that offset
  // before it drives another oscillator, even when used as an fm input.
  const double difference = result - bias;
  bias += reject * difference;
  const float ac = float(difference * (1 - .5 * reject));
  return mix == taps ? ac : sample + (ac - sample) * (float(mix) / taps);
}

float sync_filter::push(float sample) noexcept {
  mix = std::min(mix + 1, taps);
  return process(sample);
}

// a live link edit changes the carrier's phase response. finish that
// transition once even if the host splits it across several calls.
void sync_filter::release(std::span<float> samples) noexcept {
  for (auto& sample : samples) {
    if (mix <= 1) {
      *this = {};
      return;
    }
    --mix;
    sample = process(sample);
  }
}

void sync_filter::insert(double remaining, const probes& delta, bool doubled) noexcept {
  const auto phase = unsigned(doubled && remaining >= .5);
  const auto& kernel = doubled ? paired.phases[phase] : single.phases[0];
  const double t = signal::unit(doubled ? 2 * remaining - phase : remaining) * density;
  const unsigned index = std::clamp(unsigned(t + .5), 1u, density - 1);
  const float x = float(t - index);
  const float l = .5f * x * (x - 1);
  const float m = 1 - x * x;
  const float r = .5f * x * (x + 1);
  const auto& a = kernel.table[index - 1];
  const auto& b = kernel.table[index];
  const auto& c = kernel.table[index + 1];
  for (unsigned p = 0; p < count; ++p) {
    const float scale = float(delta[p]);
    const float first = l * scale;
    const float mid = m * scale;
    const float last = r * scale;
    for (unsigned j = 0; j < taps; ++j) {
      line[j] += first * a[p][j] + mid * b[p][j] + last * c[p][j];
    }
  }
}

} // namespace knf::dsp
