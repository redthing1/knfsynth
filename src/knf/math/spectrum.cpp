#include "knf/math/spectrum.hpp"

#include <algorithm>
#include <cmath>
#include <numbers>

namespace knf {
namespace {

// a low sidelobe floor keeps a strong fundamental from painting false partials.
constexpr double window_gain = .42;

auto blackman_window() noexcept {
  std::array<float, spectrum::max_frames> window;
  for (unsigned i = 0; i < window.size(); ++i) {
    const double phase = 2 * std::numbers::pi * i / window.size();
    window[i] = float(window_gain - .5 * std::cos(phase) + .08 * std::cos(2 * phase));
  }
  return window;
}

float power(float x, float y) noexcept {
  return x * x + y * y;
}

// the intervals flanking a maximum share one parabola. elsewhere
// interpolate linearly so a deep valley cannot overshoot below silence.
float peak(float a, float b, float c, float d, float lo, float hi) noexcept {
  const float slope = c - b;
  const float rise = b > c ? b - a : c - d;
  if (rise <= 0) {
    return b + slope * (b > c ? lo : hi);
  }

  const float curvature = rise + std::abs(slope);
  const float vertex = .5f + slope / curvature;
  const float t = std::clamp(vertex, lo, hi);
  return b + t * (slope + .5f * curvature * (1 - t));
}

} // namespace

unsigned spectrum::frames(double rate) noexcept {
  // target at most 12 Hz per bin before padding.
  unsigned size = 1024;
  while (size < max_frames && rate > 12 * size) {
    size *= 2;
  }
  return size;
}

double spectrum::frequency(unsigned point) noexcept {
  return 20 * std::pow(1000., double(point) / (points - 1));
}

spectrum::result spectrum::measure(
    std::span<const float> input, std::span<const float> output, double rate
) noexcept {
  const unsigned n = frames(rate);
  if (input.size() != n || output.size() != n || !(rate > 0)) {
    return {};
  }

  // remove DC with the same window so a partial cycle cannot leave a bass shelf.
  static const auto blackman = blackman_window();
  double sum_in = 0, sum_out = 0;
  const unsigned stride = max_frames / n;
  for (unsigned i = 0; i < n; ++i) {
    const float weight = blackman[i * stride];
    sum_in += input[i] * weight;
    sum_out += output[i] * weight;
  }

  const float dc_in = float(sum_in / (window_gain * n));
  const float dc_out = float(sum_out / (window_gain * n));
  for (unsigned i = 0; i < n; ++i) {
    const float weight = blackman[i * stride];
    work[i] = {(input[i] - dc_in) * weight, (output[i] - dc_out) * weight};
  }

  // zero padding samples the bass more finely without lengthening the window.
  std::fill_n(work.begin() + n, n, fft::bin{});
  fft::forward({work.data(), 2 * n});

  // store input and output power in place of each conjugate pair.
  work[0] = {};
  const auto [in, out] = work[n];
  work[n] = {in * in, out * out};
  for (unsigned k = 1; k < n; ++k) {
    const auto [x, y] = work[k];
    const auto [u, v] = work[2 * n - k];
    work[k] = {power(x + u, y - v), power(x - u, y + v)};
  }

  return project(n, rate);
}

spectrum::result spectrum::measure(std::span<const float> signals, double rate) noexcept {
  const unsigned n = frames(rate);
  if (signals.size() != 2 * n && signals.size() != 4 * n) {
    return {};
  }

  auto levels = measure(signals.first(n), signals.subspan(n, n), rate);
  if (signals.size() == 4 * n) {
    // combine power after the transform. opposite phases must stay visible.
    const auto right = measure(signals.subspan(2 * n, n), signals.last(n), rate);
    for (unsigned i = 0; i < points; ++i) {
      levels.input[i] = std::sqrt(.5f * power(levels.input[i], right.input[i]));
      levels.output[i] = std::sqrt(.5f * power(levels.output[i], right.output[i]));
    }
  }
  return levels;
}

spectrum::result spectrum::project(unsigned n, double rate) const noexcept {
  // the sum and difference already doubled the positive frequencies.
  const float scale = float(1 / (window_gain * n));
  const double bins_per_hz = 2 * n / rate;
  const double half_step = std::sqrt(frequency(1) / frequency(0));
  const double limit = std::min(frequency(points - 1) * bins_per_hz, double(n));

  // cover each log band edge to edge. interpolate where several points
  // share a bin and keep narrow peaks even when a band covers many bins.
  result levels{};
  double left = frequency(0) * bins_per_hz;
  for (unsigned i = 0; i < points && left < limit; ++i) {
    const double right = std::min(frequency(i) * bins_per_hz * half_step, limit);
    float in = 0, out = 0;
    while (left < right) {
      const unsigned k = unsigned(left);
      const double stop = std::min(right, double(k + 1));
      const float lo = float(left - k), hi = float(stop - k);
      const auto a = work[k ? k - 1 : 0];
      const auto b = work[k];
      const auto c = work[k + 1];
      const auto d = work[std::min(k + 2, n)];
      in = std::max(in, peak(a.real, b.real, c.real, d.real, lo, hi));
      out = std::max(out, peak(a.imag, b.imag, c.imag, d.imag, lo, hi));
      left = stop;
    }
    levels.input[i] = scale * std::sqrt(in);
    levels.output[i] = scale * std::sqrt(out);
  }
  return levels;
}

} // namespace knf
