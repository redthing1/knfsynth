#pragma once

#include "knf/dsp/signal.hpp"
#include "knf/patch/cycle_kernel.hpp"

#include <algorithm>
#include <array>
#include <cmath>

namespace knf::dsp {

// each harmonic has a flat passband, a linear fade, then silence.
// between successive corners the whole cycle is linear in frequency.
template <bool fold> class curve_table {
  static constexpr double shoulder = .39;
  static constexpr double stop = .49;
  static constexpr double minimum = fold ? .022 : .008;
  static constexpr double onset = .215;
  static constexpr unsigned divisions = 128;
  static constexpr unsigned rows = (fold ? divisions : divisions / 2) + 1;
  static constexpr unsigned harmonics = unsigned(stop / minimum);

  static constexpr double column(double width) noexcept {
    return (width - .035) * (divisions / .93);
  }

  // phase modulation by the third harmonic leaves only 3k + 1 and 3k - 1 in fold.
  static constexpr unsigned following(unsigned partial) noexcept {
    return partial + (fold && partial % 3 == 2 ? 2 : 1);
  }

  static constexpr unsigned interval(double step) noexcept {
    const auto audible = unsigned(stop / step);
    const auto full = unsigned(shoulder / step);
    return audible + full - (fold ? audible / 3 + full / 3 : 0);
  }

  struct band {
    double rate, scale;
    unsigned partials, length, stride, widths, high, low;
  };

  static constexpr auto layout = [] {
    std::array<band, interval(minimum) + 1> result{};
    double high = stop;
    unsigned audible = 1, full = 0, offset = 0;
    for (unsigned i = 1; i < result.size(); ++i) {
      const double enter = stop / following(audible);
      const double leave = shoulder / following(full);
      const double low = std::max({minimum, enter, leave});
      const double scale = high == low ? 0 : 1 / (high - low);

      // reserve eight samples per partial plus one group of headroom.
      // fold is odd in phase. the bent sine mirrors across half width.
      const unsigned length = 32 * (1 + (audible + 3) / 4);
      const unsigned stride = (fold ? length / 2 : length) + cycle_kernel::size;
      const unsigned widths = fold ? rows : std::min(rows, 2 + unsigned(column(high / onset)));

      // the lower endpoint becomes the next band's upper endpoint
      // until the length changes. use one kernel for both endpoints.
      const auto& previous = result[i - 1];
      unsigned start = previous.low;
      if (length != previous.length) {
        start = offset;
        offset += widths * stride;
      }
      result[i] = {high, scale, audible, length, stride, widths, start, offset};
      offset += widths * stride;

      high = low;
      if (enter >= leave) {
        audible = following(audible);
      } else {
        full = following(full);
      }
    }
    return result;
  }();

  static constexpr auto tail = layout.back();
  std::array<float, tail.low + tail.stride * tail.widths> samples;

  struct bin {
    float cosine, sine;
  };

  using spectrum = std::array<bin, harmonics>;
  using spectra = std::array<spectrum, rows>;

  // the phase and the high-frequency taper are common to all widths.
  // evaluate a group of eight neighbouring phase samples together.
  struct basis {
    static constexpr unsigned size = cycle_kernel::size;
    static_assert(size == 8);
    using group = std::array<double, size>;
    std::array<group, harmonics> x, y;
    unsigned count;

    basis(const band& b, double rate, unsigned start) noexcept : count(b.partials) {
      group sine, cosine;
      for (unsigned i = 0; i < size; ++i) {
        const auto index = int(start + i) - (cycle_kernel::radius - 1);
        const double phase = signal::tau * index / b.length;
        sine[i] = std::sin(phase);
        cosine[i] = std::cos(phase);
      }

      auto c = cosine, s = sine;
      for (unsigned h = 0; h < count; ++h) {
        const double gain = signal::unit((stop - (h + 1) * rate) / (stop - shoulder));
        for (unsigned i = 0; i < size; ++i) {
          x[h][i] = c[i] * gain;
          y[h][i] = s[i] * gain;
          const double real = c[i] * cosine[i] - s[i] * sine[i];
          s[i] = c[i] * sine[i] + s[i] * cosine[i];
          c[i] = real;
        }
      }
    }

    void write(const spectrum& wave, float* out) const noexcept {
      group value{};
      for (unsigned h = 0; h < count; ++h) {
        const auto [real, imag] = wave[h];
        for (unsigned i = 0; i < size; ++i) {
          value[i] += real * x[h][i] + imag * y[h][i];
        }
      }
      std::copy(value.begin(), value.end(), out);
    }
  };

  void bake(const spectra& waves, const band& b, double rate, unsigned offset) noexcept {
    for (unsigned i = 0; i < b.stride; i += basis::size) {
      const basis batch(b, rate, i);
      for (unsigned w = 0; w < b.widths; ++w) {
        batch.write(waves[w], samples.data() + offset + w * b.stride + i);
      }
    }
  }

public:
  static double threshold(double width) noexcept {
    return fold ? minimum : std::max(minimum, onset * std::min(width, 1 - width));
  }

  explicit curve_table(const auto& cycle) noexcept {
    constexpr unsigned n = fold ? 64 : 512;
    std::array<double, n> sine;
    for (unsigned i = 0; i < n; ++i) {
      sine[i] = std::sin(signal::tau * i / n) * (2. / n);
    }

    spectra waves;
    for (unsigned w = 0; w < rows; ++w) {
      const double width = .035 + .93 * w / divisions;
      std::array<double, n> values;
      for (unsigned i = 0; i < n; ++i) {
        values[i] = cycle(double(i) / n, width);
      }
      for (unsigned h = 1; h <= harmonics; ++h) {
        double a = 0, b = 0;
        for (unsigned i = 0; i < n; ++i) {
          a += sine[(i * h + n / 4) % n] * values[i];
          b += sine[(i * h) % n] * values[i];
        }
        waves[w][h - 1] = {float(a), float(b)};
      }
    }

    for (unsigned i = 1; i < layout.size(); ++i) {
      const auto& b = layout[i];
      if (b.length != layout[i - 1].length) {
        bake(waves, b, b.rate, b.high);
      }
      const auto low = i + 1 < layout.size() ? layout[i + 1].rate : minimum;
      bake(waves, b, low, b.low);
    }
  }

  // the two harmonic limits and their crossfade hold across a phase run.
  struct cursor {
    const band* selected{};
    float mix{};

    explicit cursor(double step) noexcept {
      if (step >= minimum && step < stop) {
        selected = &layout[interval(step)];
        mix = float((selected->rate - step) * selected->scale);
      }
    }
  };

#if defined(NDEBUG) && __has_cpp_attribute(gnu::always_inline)
  // keep the selected band's scale and addresses live across the phase run.
  [[gnu::always_inline]]
#endif
  double operator()(double phase, const cursor& pitch, double width) const noexcept {
    if (!pitch.selected) {
      return 0;
    }

    const auto& b = *pitch.selected;
    const double w = fold ? width : std::min(width, 1 - width);
    const double row = std::clamp(column(w), 0., double(b.widths - 1));
    const auto first = std::min(unsigned(row), b.widths - 2);
    const float mix = float(row - first);

    const bool reverse = fold ? phase > .5 : width > .5;
    const double position = (reverse ? 1 - phase : phase) * b.length;
    const auto* base = samples.data() + first * b.stride + unsigned(position);
    const auto read = [&](unsigned offset) {
      const auto left = cycle_windows<1>::load(base + offset);
      const auto right = cycle_windows<1>::load(base + offset + b.stride);
      return left.mix(right, mix);
    };

    const cycle_kernel kernel(position);
    const double value = kernel(read(b.high).mix(read(b.low), pitch.mix));
    return reverse ? -value : value;
  }
};

} // namespace knf::dsp
