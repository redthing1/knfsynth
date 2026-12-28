#pragma once

#include "knf/dsp/sources/edges.hpp"

namespace knf::dsp {

// the bent sine and the folded wave can move whole lobes above nyquist.
// prepare the low harmonics from the same cycle we play in the bass.
template <bool fold> class curved_wave {
  static constexpr unsigned divisions = 128;
  static constexpr unsigned harmonics = fold ? 24 : 64;

  struct bin {
    float cosine, sine;
  };

  using spectrum = std::array<bin, harmonics>;
  std::array<spectrum, divisions + 1> spectra{};

  static double cycle(double p, double w, const auto& sinusoid) noexcept {
    if constexpr (fold) {
      return sinusoid(p + (.235 / .93) * (w - .035) * sinusoid(3 * p));
    }
    const double x = p < w ? .5 * p / w : 1 - .5 * (1 - p) / (1 - w);
    return sinusoid(x) - (4 * w - 2) / signal::pi;
  }

  double limited(double phase, double step, double width) const noexcept {
    const double row = std::clamp((width - .035) * (divisions / .93), 0., double(divisions));
    const auto index = std::min(unsigned(row), divisions - 1);
    const auto& a = spectra[index];
    const auto& b = spectra[index + 1];
    const double t = row - index;
    const auto [sine, cosine] = signal::sine.quadrature(phase);
    double x = cosine, y = sine, value = 0;
    const auto count = unsigned(std::min(double(harmonics), .49 / step));
    for (unsigned i = 0; i < count; ++i) {
      const double real = a[i].cosine + t * (b[i].cosine - a[i].cosine);
      const double imag = a[i].sine + t * (b[i].sine - a[i].sine);
      const double gain = signal::unit((.49 - (i + 1) * step) / .10);
      value += gain * (x * real + y * imag);
      const double next = x * cosine - y * sine;
      y = x * sine + y * cosine;
      x = next;
    }
    return value;
  }

public:
  curved_wave() noexcept {
    // independent of the startup order of the shared sine table.
    const auto sinusoid = [](double p) { return std::sin(signal::tau * p); };
    constexpr unsigned n = fold ? 64 : 512;
    std::array<double, n> waves{};
    for (unsigned i = 0; i < n; ++i) {
      waves[i] = std::sin(signal::tau * i / n) * (2. / n);
    }
    for (unsigned j = 0; j <= divisions; ++j) {
      const double w = .035 + .93 * j / divisions;
      std::array<double, n> samples{};
      for (unsigned i = 0; i < n; ++i) {
        samples[i] = cycle(double(i) / n, w, sinusoid);
      }
      for (unsigned k = 1; k <= harmonics; ++k) {
        double a = 0, b = 0;
        for (unsigned i = 0; i < n; ++i) {
          a += waves[(i * k + n / 4) % n] * samples[i];
          b += waves[(i * k) % n] * samples[i];
        }
        spectra[j][k - 1] = {float(a), float(b)};
      }
    }
  }

  double operator()(double p, double step, double w) const noexcept {
    if (!fold && w == .5) {
      return signal::sine(p);
    }
    const double threshold = fold ? .022 : std::max(.008, .215 * std::min(w, 1 - w));
    const double blend = signal::unit(4 * (step / threshold - 1));
    if (blend == 1) {
      return limited(p, step, w);
    }
    double direct = cycle(p, w, signal::sine);
    if constexpr (!fold) {
      const double slope = signal::pi * (1 / w - 1 / (1 - w));
      direct += edges.periodic(p, step, 0, slope) +
                edges.periodic(signal::fraction(p - w), step, 0, slope);
    }
    return blend ? direct + blend * (limited(p, step, w) - direct) : direct;
  }
};

} // namespace knf::dsp
