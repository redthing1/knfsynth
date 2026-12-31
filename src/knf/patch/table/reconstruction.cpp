#include "knf/patch/table/reconstruction.hpp"
#include "knf/patch/table/spectrum.hpp"

#include <algorithm>
#include <bit>
#include <cmath>
#include <numbers>

namespace knf::table {
namespace {

constexpr unsigned resolution = limits::table_samples;
constexpr unsigned guard = wavetable::guard;
constexpr unsigned phases = 3;
constexpr unsigned top = resolution / 2;

static_assert(std::has_single_bit(resolution));
static_assert(
    std::has_single_bit(limits::table_min_samples) && limits::table_min_samples >= 16
);

constexpr unsigned level_count(unsigned size) {
  return 2 * (std::bit_width(size) - 2);
}

// the two bandwidths per octave use the same period. every group of
// three samples has one sample from each of three shifted transforms.
constexpr auto layouts = [] {
  constexpr unsigned sizes = std::bit_width(resolution / limits::table_min_samples);
  using layout = std::array<wavetable::band, level_count(resolution)>;
  std::array<layout, sizes> result{};
  unsigned samples = limits::table_min_samples;
  for (auto& layout : result) {
    unsigned offset = guard;
    unsigned count = 0;
    const auto add = [&](unsigned harmonics, unsigned length) {
      layout[count++] = {std::min(harmonics, samples / 2 - 1), length, offset};
      offset += length + 2 * guard;
    };
    for (unsigned h = 1; h <= samples / 2; h *= 2) {
      const auto length = phases * std::max(8u, h);
      if (h >= 4) {
        add(3 * h / 4, length);
      }
      add(h, length);
    }
    samples *= 2;
  }
  return result;
}();

// symmetric weights on the three nearest neighbours. matching this response
// in the spectrum and the time kernel keeps the error small up to 1/3 cycle.
constexpr std::array<double, 3> shape{.491762, .1020137, .0045482};

double response(double omega) noexcept {
  double gain = 1;
  for (unsigned i = 0; i < shape.size(); ++i) {
    gain += shape[i] * (std::cos((i + 1) * omega) - 1);
  }
  return gain;
}

const auto shifts = [] {
  std::array<std::array<fft::bin, top + 1>, phases> result;
  for (unsigned h = 0; h <= top; ++h) {
    const double omega = 2 * std::numbers::pi * h / (phases * top);
    const double scale = 1 / response(omega);
    for (unsigned p = 0; p < phases; ++p) {
      result[p][h] = {float(std::cos(p * omega) * scale), float(std::sin(p * omega) * scale)};
    }
  }
  return result;
}();

} // namespace

alignas(64) const cycle_kernel::bank reconstruction = [] {
  cycle_kernel::bank result;
  constexpr int size = cycle_kernel::size;
  constexpr int radius = int(shape.size());
  // trigonometric lagrange interpolation fits the four odd frequencies
  // between zero and the highest represented partial. pair each side tap
  // around the centre and normalise the dc response.
  constexpr double slope = 2 * std::numbers::pi / ((size - 1) * phases);
  std::array<double, size> weights{};
  for (int i = 0; i < size; ++i) {
    double denominator = 1;
    for (int j = 0; j < size; ++j) {
      if (j != i) {
        denominator *= std::sin((i - j) * slope);
      }
    }
    weights[i] = 1 / denominator;
  }

  for (unsigned r = 0; r < result.size(); ++r) {
    const double x = guard - 1 + double(r) / cycle_kernel::steps;
    std::array<double, size + 2 * radius> sines;
    for (unsigned j = 0; j < sines.size(); ++j) {
      sines[j] = std::sin((x + radius - j) * slope);
    }
    std::array<double, size> taps;
    double sum = 0;
    for (int i = 0; i < size; ++i) {
      const auto sample = [&](int shift) {
        double weight = weights[i];
        for (int j = 0; j < size; ++j) {
          if (i != j) {
            weight *= sines[j + radius + shift];
          }
        }
        return weight;
      };
      const double base = sample(0);
      double value = base;
      for (int k = 1; k <= radius; ++k) {
        value += shape[k - 1] * (.5 * (sample(-k) + sample(k)) - base);
      }
      taps[i] = value;
      sum += value;
    }
    for (int i = 0; i < size; ++i) {
      result[r][i] = float(taps[i] / sum);
    }
  }
  return result;
}();

namespace {

void bake_pair(
    std::span<const fft::bin> spectrum,
    std::span<float> data,
    wavetable::band lower,
    wavetable::band upper,
    unsigned start = 1
) noexcept {
  std::array<fft::bin, top> work;
  // pair inverse transforms only when both periods have the same length.
  // the lower channel always starts at one. the upper can select a band.
  const auto first_harmonic = lower.length ? 1 : start;
  const auto n = upper.length / phases;
  const auto stride = top / n;
  const auto mask = n - 1;

  // each inverse transform covers one third of both periods. the shift
  // precedes folding, so interleaving preserves all harmonics through n.
  for (unsigned p = 0; p < phases; ++p) {
    std::fill_n(work.begin(), n, fft::bin{});
    for (unsigned h = first_harmonic; h <= upper.harmonics; ++h) {
      const auto [c, s] = shifts[p][h * stride];
      const auto [x, y] = spectrum[h];
      const fft::bin value{x * c - y * s, y * c + x * s};
      const fft::bin hi = h >= start ? value : fft::bin{};
      const fft::bin lo = h <= lower.harmonics ? value : fft::bin{};
      auto& a = work[h & mask];
      auto& b = work[(n - h) & mask];
      a.real += lo.real - hi.imag;
      a.imag += lo.imag + hi.real;
      b.real += lo.real + hi.imag;
      b.imag += hi.real - lo.imag;
    }
    fft::inverse({work.data(), n});
    for (unsigned j = 0; j < n; ++j) {
      if (lower.length) {
        data[lower.offset + phases * j + p] = work[j].real;
      }
      data[upper.offset + phases * j + p] = work[j].imag;
    }
  }
  for (const auto& band : {lower, upper}) {
    if (!band.length) {
      continue;
    }
    auto* first = data.data() + band.offset;
    std::copy_n(first + band.length - guard, guard, first - guard);
    std::copy_n(first, guard, first + band.length);
  }
}

} // namespace

void bake(
    std::span<const fft::bin> spectrum, std::span<float> data, const wavetable::layout& planes
) noexcept {
  for (unsigned i = 0; i < planes.full.size(); i += 2) {
    bake_pair(spectrum, data, planes.full[i], planes.full[i + 1]);
  }

  const auto& below = planes.below;
  const auto& selected = planes.selected;
  if (below.length && below.length == selected.length) {
    bake_pair(spectrum, data, below, selected, planes.group.first);
    return;
  }
  if (below.length) {
    bake_pair(spectrum, data, {}, below);
  }
  if (selected.length) {
    bake_pair(spectrum, data, {}, selected, planes.group.first);
  }
}
} // namespace knf::table

namespace knf {

wavetable::layout::layout(unsigned samples, table_group range) : group(range) {
  if (!wavetable::accepts(samples) || !group.valid(samples)) {
    return;
  }
  const unsigned index = std::bit_width(samples / limits::table_min_samples) - 1;
  full = std::span(table::layouts[index]).first(table::level_count(samples));
  const auto end = [](const band& b) { return b.offset + b.length + guard; };
  primary = stride = end(full.back());
  if (!group.first) {
    return;
  }

  // inside the range each existing bandwidth already contains the
  // selected part plus one common lower prefix. beyond it a single
  // masked period serves every wider bandwidth.
  const auto level = [&](unsigned harmonic) {
    return std::ranges::lower_bound(full, harmonic, {}, &band::harmonics);
  };
  const auto append = [&](unsigned last) {
    const band b{last, level(last)->length, stride + guard};
    stride = end(b);
    return b;
  };
  if (group.first > 1 && level(group.first)->harmonics <= group.last) {
    below = append(group.first - 1);
  }
  if (group.last < full.back().harmonics) {
    selected = append(group.last);
  }
}
} // namespace knf
