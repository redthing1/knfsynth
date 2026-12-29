#include "knf/patch/cycle_kernel.hpp"
#include "knf/patch/table/spectrum.hpp"

#include <algorithm>
#include <bit>
#include <cmath>
#include <complex>
#include <limits>
#include <numbers>

namespace knf {

using namespace table;

namespace {

// place samples at their true phase on a fine periodic grid. the grid
// wraps the overlap across the seam and keeps long recordings linear.
coefficients periodic_spectrum(
    std::span<const float> samples,
    unsigned size,
    double first,
    double period,
    std::span<const float> weights = {}
) {
  constexpr unsigned oversample = 8;
  static_assert(oversample * limits::table_samples <= fft::max_size);
  const unsigned count = oversample * size;
  std::vector<double> grid(count);
  const double step = count / period;
  for (unsigned i = 0; i < samples.size(); ++i) {
    double x = step * (i - first);
    if (x < 0) {
      x += count;
    }
    const auto j = unsigned(x);
    const double sample = samples[i] * (weights.empty() ? 1. : weights[i]);
    cycle_kernel(x - j).deposit(grid, j, sample);
  }

  coefficients spectrum(count);
  for (unsigned i = 0; i < count; ++i) {
    spectrum[i] = {float(grid[i] / period), 0};
  }
  fft::forward(spectrum);
  return spectrum;
}

wavetable::cycle time_domain(unsigned size, unsigned highest, const auto& read) {
  coefficients spectrum(size);
  spectrum[0] = read(0);
  for (unsigned h = 1; h <= highest && h < size / 2; ++h) {
    const auto bin = read(h);
    spectrum[h] = bin;
    spectrum[size - h] = {bin.real, -bin.imag};
  }
  fft::inverse(spectrum);

  wavetable::cycle result(size);
  for (unsigned i = 0; i < size; ++i) {
    result[i] = spectrum[i].real;
  }
  return result;
}

using harmonic = std::complex<double>;

// the overlap makes nearby harmonics weakly correlated on a fractional
// period. the correlation depends only on bin distance, so the whole fit
// uses one row of the normal matrix and a Levinson recursion.
void fit(std::span<harmonic> bins, std::span<const fft::bin> window, unsigned size) {
  // the two end bins coincide at Nyquist. limit the gain on their
  // unresolved component unless the output discards them altogether.
  const auto floor = bins.size() > size ? 1e-5 : .5;
  std::vector<harmonic> prediction(bins.size());
  prediction[0] = 1;

  double energy = window[0].real;
  bins[0] /= energy;
  bool diagonal = true;
  for (unsigned k = 1; k < bins.size(); ++k) {
    const auto [x, y] = window[k];
    if (diagonal && x * x + y * y < 1e-12) {
      bins[k] /= energy;
      continue;
    }
    diagonal = false;

    harmonic residual = bins[k], reflection = 0;
    for (unsigned j = 0; j < k; ++j) {
      const harmonic correlation{window[k - j].real, window[k - j].imag};
      residual -= correlation * bins[j];
      reflection -= correlation * prediction[j];
    }
    reflection /= energy;
    prediction[k] = reflection;
    for (unsigned j = 1; j <= k / 2; ++j) {
      const auto a = prediction[j], b = prediction[k - j];
      prediction[j] = a + reflection * std::conj(b);
      prediction[k - j] = b + reflection * std::conj(a);
    }

    energy = std::max(energy * (1 - std::norm(reflection)), floor);
    const auto change = residual / energy;
    for (unsigned j = 0; j < k; ++j) {
      bins[j] += change * std::conj(prediction[k - j]);
    }
    bins[k] = change;
  }
}

} // namespace

wavetable::cycle wavetable::from_period(std::span<const float> samples, unsigned size) {
  if (!accepts(size)) {
    return {};
  }
  if (samples.empty()) {
    return cycle(size);
  }
  if (samples.size() == size) {
    return {samples.begin(), samples.end()};
  }

  const auto spectrum = periodic_spectrum(samples, size, 0, double(samples.size()));
  // an even input's last bin splits evenly between opposite bins.
  return time_domain(size, unsigned(samples.size() / 2), [&](unsigned h) {
    auto bin = spectrum[h];
    if (2 * h == samples.size()) {
      bin = {bin.real * .5f, 0};
    }
    return bin;
  });
}

wavetable::cycle wavetable::from_window(
    std::span<const float> signal, double first, double period, unsigned size
) {
  if (!accepts(size) ||
      !(period >= 3 && first >= 0 && first + period <= double(signal.size()))) {
    return {};
  }

  // make the sides of the join complementary. keep the centre intact.
  const auto end = first + period;
  const double width = std::min(period * .5, std::max(5., .08 * period));
  const auto start = unsigned(std::max(0., std::ceil(first - width)));
  const auto stop = unsigned(std::min(std::ceil(end + width), double(signal.size())));
  const auto samples = signal.subspan(start, stop - start);
  std::vector<float> window(samples.size());
  for (unsigned i = 0; i < samples.size(); ++i) {
    if (!std::isfinite(samples[i])) {
      return {};
    }
    const auto x = double(start + i);
    const auto t = std::clamp(.5 + .5 * std::min(x - first, end - x) / width, 0., 1.);
    window[i] = float(t * t * t * (10 + t * (-15 + 6 * t)));
  }

  // include a narrow band above the table limit in the fit so those
  // harmonics don't leak into the top of a shorter output wave.
  const auto highest = std::min(size / 2 + 24, unsigned(.5 * period));
  const auto count = 2 * highest + 1;
  const auto width_samples = std::min(size, std::bit_ceil(count));
  const auto weights = periodic_spectrum(window, width_samples, first - start, period);
  const auto signal_bins =
      periodic_spectrum(samples, width_samples, first - start, period, window);
  std::vector<harmonic> bins(count);
  for (unsigned h = 0; h <= highest; ++h) {
    bins[highest + h] = {signal_bins[h].real, signal_bins[h].imag};
    bins[highest - h] = std::conj(bins[highest + h]);
  }
  fit(bins, weights, size);

  return time_domain(size, highest, [&](unsigned h) {
    const auto bin = (bins[highest + h] + std::conj(bins[highest - h])) * .5;
    return fft::bin{float(bin.real()), float(bin.imag())};
  });
}

double wavetable::cycle_error(std::span<const float> signal, double period) noexcept {
  constexpr auto invalid = std::numeric_limits<double>::infinity();
  if (!(period >= 3 && 2 * period <= double(signal.size()))) {
    return invalid;
  }
  signal = signal.first(unsigned(std::ceil(2 * period)));

  // compare symmetric reads. the polynomial with a root at every
  // harmonic has opposite ends, given by this sine-product recurrence.
  // include a Nyquist root for even lags and bound the work on long cycles.
  constexpr unsigned taps = 64;
  std::array<double, taps> weights{1};
  const auto lag = unsigned(std::ceil(period));
  const auto half = (lag - 1) / 2;
  const auto count = period == lag ? 1u : std::min(half + 1, taps);
  const double angle = std::numbers::pi / period;
  double current = 1;
  for (unsigned i = 1; i < count; ++i) {
    const auto previous = current;
    current = -previous * std::sin(angle * (2 * half + 2 - i)) / std::sin(angle * i);
    weights[i] = lag % 2 ? current : current + previous;
  }

  const double dc = signal[0];
  const auto frames = unsigned(signal.size()) - lag;
  double error = 0, power = 0, mean = 0;
  for (unsigned i = 0; i < frames; ++i) {
    double a = 0, b = 0;
    for (unsigned j = 0; j < count; ++j) {
      a += (signal[i + j] - dc) * weights[j];
      b += (signal[i + lag - j] - dc) * weights[j];
    }
    mean += a + b;
    power += a * a + b * b;
    error += (a - b) * (a - b);
  }
  power -= mean * mean / (2 * frames);
  if (!std::isfinite(error) || power <= 1e-18 * frames) {
    return invalid;
  }
  return std::sqrt(2 * error / power);
}

} // namespace knf
