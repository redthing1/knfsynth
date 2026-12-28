#pragma once

#include "knf/dsp/sources/edges.hpp"

#include <array>
#include <cstddef>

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

  template <std::size_t n>
  std::array<double, n> limited(
      const std::array<double, n>& phase,
      const std::array<double, n>& step,
      double width,
      const std::array<double, n>& blend
  ) const noexcept {
    const double row = std::clamp((width - .035) * (divisions / .93), 0., double(divisions));
    const auto index = std::min(unsigned(row), divisions - 1);
    const auto& a = spectra[index];
    const auto& b = spectra[index + 1];
    const double t = row - index;

    std::array<double, n> sine, cosine, value{};
    unsigned count = 0;
    for (unsigned k = 0; k < n; ++k) {
      const auto [y, x] = signal::sine.quadrature(phase[k]);
      sine[k] = y;
      cosine[k] = x;
      if (blend[k] > 0) {
        count = std::max(count, unsigned(std::min(double(harmonics), .49 / step[k])));
      }
    }

    // the slower phase can keep one or more additional partials.
    // the taper contributes zero past the other phase's passband.
    auto x = cosine, y = sine;
    for (unsigned i = 0; i < count; ++i) {
      const double real = a[i].cosine + t * (b[i].cosine - a[i].cosine);
      const double imag = a[i].sine + t * (b[i].sine - a[i].sine);
      for (unsigned k = 0; k < n; ++k) {
        const double gain = signal::unit((.49 - (i + 1) * step[k]) / .10);
        value[k] += gain * (x[k] * real + y[k] * imag);
        const double next = x[k] * cosine[k] - y[k] * sine[k];
        y[k] = x[k] * sine[k] + y[k] * cosine[k];
        x[k] = next;
      }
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

  template <std::size_t n>
  std::array<double, n> operator()(
      const std::array<double, n>& p, const std::array<double, n>& step, double w
  ) const noexcept {
    std::array<double, n> direct{}, blend{};
    const double threshold = fold ? .022 : std::max(.008, .215 * std::min(w, 1 - w));
    bool limit = false;
    for (unsigned k = 0; k < n; ++k) {
      if (!fold && w == .5) {
        direct[k] = signal::sine(p[k]);
        continue;
      }

      blend[k] = signal::unit(4 * (step[k] / threshold - 1));
      limit |= blend[k] > 0;
      if (blend[k] == 1) {
        continue;
      }

      direct[k] = cycle(p[k], w, signal::sine);
      if constexpr (!fold) {
        const double slope = signal::pi * (1 / w - 1 / (1 - w));
        direct[k] += edges.periodic(p[k], step[k], 0, slope) +
                     edges.periodic(signal::fraction(p[k] - w), step[k], 0, slope);
      }
    }

    if (limit) {
      const auto band = limited(p, step, w, blend);
      for (unsigned k = 0; k < n; ++k) {
        if (blend[k]) {
          direct[k] = blend[k] == 1 ? band[k] : direct[k] + blend[k] * (band[k] - direct[k]);
        }
      }
    }
    return direct;
  }
};

} // namespace knf::dsp
