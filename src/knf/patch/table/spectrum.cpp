#include "knf/patch/table/spectrum.hpp"
#include "knf/patch/cycle_kernel.hpp"

#include <algorithm>
#include <bit>
#include <cmath>
#include <numbers>

namespace knf::table {
namespace {

constexpr unsigned resolution = limits::table_samples;
constexpr unsigned grid_size = 8 * resolution;

const auto roots = [] {
  std::array<bin, grid_size / 2> result{};
  for (unsigned i = 0; i < result.size(); ++i) {
    const double phase = 2 * std::numbers::pi * i / grid_size;
    result[i] = {float(std::cos(phase)), float(std::sin(phase))};
  }
  return result;
}();

} // namespace

void transform(std::span<bin> data, bool inverse) noexcept {
  const auto n = unsigned(data.size());
  unsigned reverse = 0;
  for (unsigned i = 1; i < n; ++i) {
    unsigned bit = n / 2;
    while (reverse & bit) {
      reverse ^= bit;
      bit >>= 1;
    }
    reverse |= bit;
    if (i < reverse) {
      std::swap(data[i], data[reverse]);
    }
  }

  for (unsigned width = 2; width <= n; width *= 2) {
    const unsigned half = width / 2;
    const unsigned stride = grid_size / width;
    for (unsigned base = 0; base < n; base += width) {
      for (unsigned j = 0; j < half; ++j) {
        const auto [c, s] = roots[j * stride];
        const float y = inverse ? s : -s;
        auto& a = data[base + j];
        auto& b = data[base + j + half];
        const float real = b.real * c - b.imag * y;
        const float imag = b.imag * c + b.real * y;
        b = {a.real - real, a.imag - imag};
        a = {a.real + real, a.imag + imag};
      }
    }
  }
}

coefficients spectrum_of(const wavetable::cycle& input) {
  coefficients spectrum(input.size());
  const float scale = 1.f / float(input.size());
  for (unsigned i = 0; i < input.size(); ++i) {
    spectrum[i] = {input[i] * scale, 0};
  }
  transform(spectrum, false);
  spectrum.resize(input.size() / 2);
  return spectrum;
}

wavetable::cycle synthesize(std::span<const bin> harmonics) {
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
  transform(work, true);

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
  const unsigned count = 8 * size;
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
  transform(spectrum, false);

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
  transform(work, true);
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
