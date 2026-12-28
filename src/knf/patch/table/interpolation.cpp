#include "knf/patch/table/spectrum.hpp"

#include <algorithm>
#include <cmath>
#include <complex>
#include <numbers>

namespace knf::table {
namespace {

using harmonic = std::complex<double>;
constexpr unsigned terms = wavetable::residual::terms;

struct node {
  double x;
  std::array<double, terms> powers;
};

// in this basis the kth correction is sin(theta) sin((k+1) theta),
// bounded by one and zero at both original keys. a short sine transform
// gives the coefficients at the same interior chebyshev nodes.
const auto nodes = [] {
  std::array<node, terms> grid{};
  for (unsigned i = 0; i < terms; ++i) {
    const double angle = (i + 1) * std::numbers::pi / (terms + 1);
    grid[i].x = std::cos(angle);
    for (unsigned j = 0; j < terms; ++j) {
      grid[i].powers[j] = 2 * std::sin((j + 1) * angle) / ((terms + 1) * std::sin(angle));
    }
  }
  return grid;
}();

// after truncation convert the remaining second-kind chebyshev polynomials
// to ordinary powers. horner evaluation stays a single multiply and add.
constexpr auto monomials = [] {
  std::array<std::array<int, terms>, terms> p{};
  p[0][0] = 1;
  p[1][1] = 2;
  for (unsigned n = 2; n < terms; ++n) {
    for (unsigned j = 0; j <= n; ++j) {
      p[n][j] = (j ? 2 * p[n - 1][j - 1] : 0) - p[n - 2][j];
    }
  }
  return p;
}();

void to_monomials(unsigned count, unsigned positive, coefficients& data) noexcept {
  for (unsigned i = 0; i < count; ++i) {
    auto* output = data.data() + i * positive;
    for (unsigned h = 1; h < positive; ++h) {
      output[h].real *= monomials[i][i];
      output[h].imag *= monomials[i][i];
    }
    for (unsigned j = i + 2; j < count; j += 2) {
      const auto* input = data.data() + j * positive;
      const float scale = float(monomials[j][i]);
      for (unsigned h = 1; h < positive; ++h) {
        output[h].real += input[h].real * scale;
        output[h].imag += input[h].imag * scale;
      }
    }
  }
}

double turn(harmonic a, harmonic b) noexcept {
  const auto arc = std::conj(a) * b;
  const double angle = std::arg(arc);

  // the two half turns are equally short. choose a stable orientation even
  // with fft roundoff and traverse it backwards when the pair is reversed.
  if (arc.real() < 0 && std::abs(arc.imag()) < -2e-6 * arc.real()) {
    const auto axis = a - b;
    const double component =
        std::abs(axis.real()) > std::abs(axis.imag()) ? axis.real() : axis.imag();
    if (std::signbit(component) != std::signbit(angle)) {
      return angle - std::copysign(2 * std::numbers::pi, angle);
    }
  }
  return angle;
}

struct partial_arc {
  harmonic a, b;
  double first = std::abs(a);
  double last = std::abs(b);
  double angle = turn(a, b);

  static constexpr double floor = 5e-7;

  // near the noise floor, spend the phase rotation while the partial is
  // still quiet. the inverse square falls away quickly for audible bins.
  // interpolating in one magnitude coordinate keeps subdivided arcs intact.
  static double coordinate(double level) noexcept {
    const double x = floor / (level - floor);
    return level - x * x;
  }

  harmonic operator()(double t) const noexcept {
    const double low = std::min(first, last);
    if (low <= floor) {
      return a + t * (b - a);
    }

    const double magnitude = first + t * (last - first);
    double phase = t;
    if (std::abs(first - last) > 1e-12) {
      const double from = coordinate(first);
      phase = (coordinate(magnitude) - from) / (coordinate(last) - from);
    }
    return a / first * std::polar(magnitude, phase * angle);
  }
};

std::array<harmonic, terms> correction(harmonic a, harmonic b) noexcept {
  std::array<harmonic, terms> result{};
  constexpr auto silence = partial_arc::floor * partial_arc::floor;
  if (std::min(std::norm(a), std::norm(b)) <= silence || a == b) {
    return result;
  }
  const partial_arc arc{a, b};
  for (const auto& [x, powers] : nodes) {
    const double t = .5 * (1 - x);
    const auto extra = arc(t) - (a + t * (b - a));
    for (unsigned j = 0; j < terms; ++j) {
      result[j] += extra * powers[j];
    }
  }
  return result;
}

std::shared_ptr<const wavetable::residual> prepare_planes(
    unsigned count,
    const coefficients& spectra,
    unsigned positive,
    const wavetable::layout& planes
) {
  const auto storage = planes.stride;
  auto result = std::make_shared<wavetable::residual>();
  const auto kept = std::min(count, wavetable::residual::keep);
  result->data.resize(storage * kept);
  result->stride = storage;
  const auto bake_term = [&](std::span<float> data, unsigned term) {
    bake(std::span(spectra).subspan(term * positive, positive), data, planes);
  };
  for (unsigned i = 0; i < kept; ++i) {
    bake_term(std::span(result->data).subspan(i * storage, storage), kept - 1 - i);
  }
  // reverse the polynomial for horner evaluation. scaling successive
  // high terms by a common ratio leaves just one gain to undo at playback.
  const unsigned compressed = count - kept;
  if (compressed) {
    std::vector<float> work(storage * compressed);
    float peak = 1.e-12f, group_peak = 1.e-12f;
    float factor = 1;
    for (unsigned j = kept; j < count; ++j) {
      auto term = std::span(work).subspan((count - j - 1) * storage, storage);
      bake_term(term, j);
      const auto measure = [&](std::span<float> samples, float& maximum) {
        for (auto& v : samples) {
          v *= factor;
          maximum = std::max(maximum, std::abs(v));
        }
      };
      measure(term.first(planes.primary), peak);
      measure(term.subspan(planes.primary), group_peak);
      factor /= wavetable::residual::ratio;
    }
    // a second output must never alter the rounding of the main cycle.
    // even a tiny change to an FM driver can accumulate as pitch drift.
    result->scale = peak / 32766.f;
    result->group_scale = group_peak / 32766.f;
    result->tail.resize(work.size());
    const auto pack = [&](unsigned first, unsigned end, float scale) {
      const float multiplier = 1.f / scale;
      for (unsigned plane = 0; plane < work.size(); plane += storage) {
        for (unsigned i = first; i < end; ++i) {
          const float v = work[plane + i] * multiplier;
          result->tail[plane + i] = std::int16_t(v + std::copysign(.5f, v));
        }
      }
    };
    pack(0, planes.primary, result->scale);
    pack(planes.primary, storage, result->group_scale);
  }
  return result;
}

} // namespace

std::shared_ptr<const wavetable::residual> make_curve(
    const wavetable::cycle& first,
    const wavetable::cycle& second,
    const wavetable::layout& planes
) {
  const auto a = spectrum_of(first);
  const auto b = spectrum_of(second);
  const auto resolution = unsigned(first.size());
  const auto positive = resolution / 2;
  coefficients spectra(positive * terms);
  std::array<double, terms> energy{};
  for (unsigned h = 1; h < resolution / 2; ++h) {
    const auto curve = correction({a[h].real, a[h].imag}, {b[h].real, b[h].imag});
    for (unsigned i = 0; i < terms; ++i) {
      energy[i] += 2 * std::norm(curve[i]);
      spectra[i * positive + h] = {float(curve[i].real()), float(curve[i].imag())};
    }
  }
  // the omitted planes are each weighted by at most one. their combined
  // worst-case rms therefore cannot exceed the sum of their rms levels.
  unsigned count = terms;
  double budget = 2.e-6;
  while (count) {
    const double rms = std::sqrt(energy[count - 1]);
    if (rms > budget) {
      break;
    }
    budget -= rms;
    --count;
  }
  if (!count) {
    return {};
  }

  to_monomials(count, positive, spectra);
  return prepare_planes(count, spectra, positive, planes);
}
} // namespace knf::table

namespace knf {

wavetable::cycle wavetable::materialize(const cycle& a, const cycle& b, mode kind, double t) {
  using namespace table;
  const auto resolution = unsigned(a.size());
  if (!accepts(resolution) || b.size() != a.size()) {
    return {};
  }
  if (kind == mode::step) {
    return t > .5 ? b : a;
  }
  if (t <= 0 || t >= 1) {
    return t <= 0 ? a : b;
  }
  cycle result(resolution);
  if (kind == mode::linear) {
    for (unsigned i = 0; i < resolution; ++i) {
      result[i] = float(a[i] + t * (double(b[i]) - a[i]));
    }
    return result;
  }

  const auto first = spectrum_of(a);
  const auto last = spectrum_of(b);
  coefficients work(resolution);
  for (unsigned h = 1; h < resolution / 2; ++h) {
    const partial_arc arc{{first[h].real, first[h].imag}, {last[h].real, last[h].imag}};
    const auto value = kind == mode::spectral
                           ? arc(t)
                           : harmonic{0, -(arc.first + t * (arc.last - arc.first))};
    work[h] = {float(value.real()), float(value.imag())};
    work[resolution - h] = {work[h].real, -work[h].imag};
  }

  transform(work, true);
  for (unsigned i = 0; i < resolution; ++i) {
    result[i] = work[i].real;
  }
  return result;
}

} // namespace knf
