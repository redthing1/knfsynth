#include "knf/patch/wavetable.hpp"
#include "knf/patch/cycle_kernel.hpp"

#include <algorithm>
#include <bit>
#include <cmath>
#include <numbers>

namespace knf {
namespace {

constexpr unsigned resolution = limits::cycle_samples;
static_assert(std::has_single_bit(resolution) && resolution >= 16);

constexpr auto guard = wavetable::guard;

// use two bandwidths per octave above the first two harmonics. each
// period has guard samples on either side for interpolation.
constexpr auto layout = [] {
  std::array<wavetable::band, 2 * (std::bit_width(resolution) - 2)> bands{};
  unsigned offset = guard;
  unsigned count = 0;
  const auto add = [&](unsigned harmonics, unsigned length) {
    bands[count++] = {std::min(harmonics, resolution / 2 - 1), length, offset};
    offset += length + 2 * guard;
  };
  for (unsigned top = 1; top <= resolution / 2; top *= 2) {
    const auto length = std::max(32u, 8 * top);
    if (top >= 4) {
      add(3 * top / 4, length);
    }
    add(top, length);
  }
  return bands;
}();

constexpr unsigned longest = layout.back().length;
constexpr unsigned storage = layout.back().offset + longest + guard;

struct bin {
  float real, imag;
};

constexpr unsigned grid_size = 8 * resolution;
static_assert(grid_size >= longest);

const auto roots = [] {
  std::array<bin, grid_size / 2> result{};
  for (unsigned i = 0; i < result.size(); ++i) {
    const double phase = 2 * std::numbers::pi * i / grid_size;
    result[i] = {float(std::cos(phase)), float(std::sin(phase))};
  }
  return result;
}();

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

} // namespace

std::span<const wavetable::band> wavetable::bands() noexcept {
  return layout;
}

wavetable::cycle wavetable::from_period(std::span<const float> samples) noexcept {
  cycle result{};
  if (samples.empty()) {
    return result;
  }
  if (samples.size() == resolution) {
    std::ranges::copy(samples, result.begin());
    return result;
  }

  // place the cut on a fine periodic grid. a long recording still costs
  // one pass over its samples and two fixed-size transforms.
  std::array<double, grid_size> grid{};
  const double step = double(grid_size) / samples.size();
  for (unsigned i = 0; i < samples.size(); ++i) {
    const double x = step * i;
    const auto j = unsigned(x);
    cycle_kernel(x - j).deposit(grid, j, samples[i]);
  }
  std::array<bin, grid_size> spectrum;
  for (unsigned i = 0; i < grid.size(); ++i) {
    spectrum[i] = {float(grid[i] / samples.size()), 0};
  }
  transform(spectrum, false);

  // omit frequencies above either bandwidth. the last bin of an even,
  // shorter input is real and splits evenly between the two output bins.
  std::array<bin, resolution> work{};
  work[0] = spectrum[0];
  for (unsigned h = 1; h < resolution / 2 && h * 2 <= samples.size(); ++h) {
    auto value = spectrum[h];
    if (h * 2 == samples.size()) {
      value = {value.real * .5f, 0};
    }
    work[h] = value;
    work[resolution - h] = {value.real, -value.imag};
  }
  transform(work, true);
  for (unsigned i = 0; i < result.size(); ++i) {
    result[i] = work[i].real;
  }
  return result;
}

wavetable::frame::frame(const cycle& input) : original(input), data(storage) {
  std::array<bin, resolution> spectrum;
  for (unsigned i = 0; i < resolution; ++i) {
    spectrum[i] = {input[i] / resolution, 0};
  }
  transform(spectrum, false);

  // two bands of equal length fit in one inverse transform, one on each
  // axis. omit dc and the ambiguous nyquist bin in both.
  std::array<bin, longest> work;
  for (unsigned i = 0; i < layout.size(); i += 2) {
    const auto lower = layout[i];
    const auto upper = layout[i + 1];
    const auto n = lower.length;
    std::fill_n(work.begin(), n, bin{});
    for (unsigned h = 1; h <= upper.harmonics; ++h) {
      const auto hi = spectrum[h];
      const auto lo = h <= lower.harmonics ? hi : bin{};
      work[h] = {lo.real - hi.imag, lo.imag + hi.real};
      work[n - h] = {lo.real + hi.imag, hi.real - lo.imag};
    }
    transform({work.data(), n}, true);

    for (unsigned j = 0; j < n + 2 * guard; ++j) {
      const auto sample = work[(j + n - guard) & (n - 1)];
      data[lower.offset - guard + j] = sample.real;
      data[upper.offset - guard + j] = sample.imag;
    }
  }
}

wavetable::wavetable(std::span<const point> input, const wavetable* previous) {
  if (input.empty() || input.size() > limits::frames) {
    return;
  }
  double last = -1;
  for (const auto& [at, wave] : input) {
    if (!(at >= 0 && at > last && at <= 1) ||
        !std::ranges::all_of(wave, [](float v) { return v >= -1 && v <= 1; })) {
      return;
    }
    last = at;
  }

  frames.reserve(input.size());
  for (const auto& [at, wave] : input) {
    if (previous) {
      const auto& old = previous->frames;
      const auto same =
          std::ranges::find_if(old, [&](const key& k) { return k.wave->original == wave; });
      if (same != old.end()) {
        frames.push_back({at, same->wave});
        continue;
      }
    }
    frames.push_back({at, std::make_shared<const frame>(wave)});
  }
}

wavetable::interval wavetable::at(double position) const noexcept {
  const auto right = std::ranges::upper_bound(frames, position, {}, &key::at);
  if (right == frames.begin()) {
    return {right->wave->data.data(), nullptr, 0, right->at};
  }
  const auto& left = right[-1];
  const auto* wave = left.wave->data.data();
  if (right == frames.end()) {
    return {wave, nullptr, left.at, 1};
  }
  return {wave, right->wave->data.data(), left.at, right->at};
}

} // namespace knf
