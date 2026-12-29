#include "knf/patch/table/spectrum.hpp"
#include "knf/patch/cycle_kernel.hpp"

#include <algorithm>
#include <bit>
#include <cmath>

namespace knf::table {

coefficients spectrum_of(const wavetable::cycle& input) {
  coefficients spectrum(input.size());
  const float scale = 1.f / float(input.size());
  for (unsigned i = 0; i < input.size(); ++i) {
    spectrum[i] = {input[i] * scale, 0};
  }
  fft::forward(spectrum);
  spectrum.resize(input.size() / 2);
  return spectrum;
}

wavetable::cycle synthesize(std::span<const fft::bin> harmonics) {
  const auto size = unsigned(2 * harmonics.size());
  if (!wavetable::accepts(size)) {
    return {};
  }

  // brushes supply only the change to the audible harmonics. leave DC
  // and Nyquist in the source wave, including on imported recordings.
  coefficients work(size);
  for (unsigned h = 1; h < harmonics.size(); ++h) {
    const auto [x, y] = harmonics[h];
    work[h] = {x, y};
    work[size - h] = {x, -y};
  }
  fft::inverse(work);

  wavetable::cycle time(size);
  for (unsigned i = 0; i < size; ++i) {
    time[i] = work[i].real;
  }
  return time;
}

} // namespace knf::table

namespace knf {

using namespace table;

bool wavetable::accepts(unsigned samples) noexcept {
  return samples >= limits::table_min_samples && samples <= limits::table_samples &&
         std::has_single_bit(samples);
}

wavetable::cycle wavetable::from_period(std::span<const float> samples, unsigned size) {
  if (!accepts(size)) {
    return {};
  }
  cycle result(size);
  if (samples.empty()) {
    return result;
  }
  if (samples.size() == size) {
    std::ranges::copy(samples, result.begin());
    return result;
  }

  // place the cut on a fine periodic grid. a long recording still costs
  // one pass over its samples and two fixed-size transforms.
  constexpr unsigned oversample = 8;
  static_assert(oversample * limits::table_samples <= fft::max_size);
  const unsigned count = oversample * size;
  std::vector<double> grid(count);
  const double step = double(count) / double(samples.size());
  for (unsigned i = 0; i < samples.size(); ++i) {
    const double x = step * i;
    const auto j = unsigned(x);
    cycle_kernel(x - j).deposit(grid, j, samples[i]);
  }
  coefficients spectrum(count);
  for (unsigned i = 0; i < count; ++i) {
    spectrum[i] = {float(grid[i] / double(samples.size())), 0};
  }
  fft::forward(spectrum);

  // omit frequencies above either bandwidth. the last bin of an even,
  // shorter input is real and splits evenly between the two output bins.
  coefficients work(size);
  work[0] = spectrum[0];
  for (unsigned h = 1; h < size / 2 && h * 2 <= samples.size(); ++h) {
    auto value = spectrum[h];
    if (h * 2 == samples.size()) {
      value = {value.real * .5f, 0};
    }
    work[h] = value;
    work[size - h] = {value.real, -value.imag};
  }
  fft::inverse(work);
  for (unsigned i = 0; i < size; ++i) {
    result[i] = work[i].real;
  }
  return result;
}

wavetable::frame::frame(cycle input, bool aligned, const layout& planes)
    : original(std::move(input)) {
  auto spectrum = spectrum_of(original);
  double tail = 0;
  for (unsigned h = unsigned(spectrum.size()) - 1; h; --h) {
    const auto [x, y] = spectrum[h];
    tail += 2 * (x * x + y * y);
    if (tail > 1e-12) {
      highest = h;
      break;
    }
  }
  if (aligned) {
    for (unsigned h = 1; h < spectrum.size(); ++h) {
      const auto bin = spectrum[h];
      spectrum[h] = {0, -std::hypot(bin.real, bin.imag)};
    }
  }
  data.resize(planes.stride);
  bake(spectrum, data, planes);
}

} // namespace knf
