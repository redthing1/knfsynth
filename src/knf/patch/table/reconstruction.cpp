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
  std::array<std::array<bin, top + 1>, phases> result;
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

const cycle_kernel::bank reconstruction = [] {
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

std::span<const wavetable::band> bands(unsigned size) noexcept {
  const unsigned index = std::bit_width(size / limits::table_min_samples) - 1;
  return std::span(layouts[index]).first(level_count(size));
}

unsigned storage_size(unsigned size) noexcept {
  const auto& last = bands(size).back();
  return last.offset + last.length + guard;
}

void bake(std::span<const bin> spectrum, std::span<float> data) noexcept {
  std::array<bin, top> work;
  const auto layout = bands(2 * unsigned(spectrum.size()));
  for (unsigned i = 0; i < layout.size(); i += 2) {
    const auto lower = layout[i];
    const auto upper = layout[i + 1];
    const auto n = upper.length / phases;
    const auto stride = top / n;
    const auto mask = n - 1;

    // each inverse transform covers one third of both periods. the shift
    // precedes folding, so interleaving preserves all harmonics through n.
    for (unsigned p = 0; p < phases; ++p) {
      std::fill_n(work.begin(), n, bin{});
      for (unsigned h = 1; h <= upper.harmonics; ++h) {
        const auto [c, s] = shifts[p][h * stride];
        const auto [x, y] = spectrum[h];
        const bin hi{x * c - y * s, y * c + x * s};
        const bin lo = h <= lower.harmonics ? hi : bin{};
        auto& a = work[h & mask];
        auto& b = work[(n - h) & mask];
        a.real += lo.real - hi.imag;
        a.imag += lo.imag + hi.real;
        b.real += lo.real + hi.imag;
        b.imag += hi.real - lo.imag;
      }
      transform({work.data(), n}, true);
      for (unsigned j = 0; j < n; ++j) {
        data[lower.offset + phases * j + p] = work[j].real;
        data[upper.offset + phases * j + p] = work[j].imag;
      }
    }
    for (const auto& band : {lower, upper}) {
      auto* first = data.data() + band.offset;
      std::copy_n(first + band.length - guard, guard, first - guard);
      std::copy_n(first, guard, first + band.length);
    }
  }
}

} // namespace knf::table
