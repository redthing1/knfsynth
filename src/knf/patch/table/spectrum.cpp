#include "knf/patch/table/spectrum.hpp"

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
