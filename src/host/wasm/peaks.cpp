#include "host/wasm/peaks.hpp"

#include <algorithm>
#include <array>
#include <bit>
#include <cmath>
#include <numbers>

namespace knf::host::plots {
namespace {

// a periodic Blackman-Harris window keeps quiet neighbours of a loud
// partial visible. scaling a full-scale sine to unity gives both draws
// the same level reference, including when one cancels almost completely.
const auto& analysis_window() {
  static const auto window = [] {
    std::array<float, fft::max_size> weights;
    for (unsigned i = 0; i < weights.size(); ++i) {
      const double t = 2 * std::numbers::pi * i / weights.size();
      const double weight =
          .35875 - .48829 * std::cos(t) + .14128 * std::cos(2 * t) - .01168 * std::cos(3 * t);
      weights[i] = float(2 * weight / .35875);
    }
    return weights;
  }();
  return window;
}

} // namespace

std::span<float> source_peaks::prepare(double rate, double hz, double width) {
  // narrow peaks need more time to settle. eight periods otherwise
  // separate neighbouring partials without delaying high notes.
  const double cycles = width > 0 ? std::max(8., 5. / width) : 8.;
  const double period = rate / std::max(hz, 1.);
  const double span = std::clamp(cycles * period, 512., double(fft::max_size));
  samples.resize(std::bit_ceil(unsigned(std::ceil(span))));
  return samples;
}

const float* source_peaks::measure(double rate) {
  const auto& window = analysis_window();
  const auto n = samples.size();
  work.resize(n);
  for (unsigned i = 0; i < n; ++i) {
    work[i] = {samples[i] * window[i * (window.size() / n)] / float(n), 0};
  }
  fft::forward(work);

  auto power = [&](unsigned i) {
    const auto [x, y] = work[i];
    return double(x) * x + double(y) * y;
  };
  auto db = [](double value) { return 10 * std::log10(std::max(value, 1e-24)); };

  // interpolate the summit in log amplitude. return only resolved peaks,
  // in ascending frequency, in the space previously used by the samples.
  unsigned count = 0;
  double left = power(0), centre = power(1);
  for (unsigned i = 1; i < n / 2; ++i) {
    const double right = power(i + 1);
    if (centre > 1e-8 && centre > left && centre >= right) {
      const double a = db(left), b = db(centre), c = db(right);
      const double bend = 2 * b - a - c;
      const double offset = bend > 0 ? .5 * (c - a) / bend : 0;
      samples[1 + 2 * count] = float((i + offset) * rate / n);
      samples[2 + 2 * count] = float(b + .25 * (c - a) * offset);
      ++count;
    }
    left = centre;
    centre = right;
  }
  samples[0] = float(count);
  return samples.data();
}

} // namespace knf::host::plots
