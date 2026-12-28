#include "knf/patch/table/spectrum.hpp"

#include <algorithm>
#include <cmath>
#include <complex>
#include <numbers>

namespace knf::table {
namespace {

using harmonic = std::complex<double>;
constexpr unsigned terms = 8;

struct node {
  double x;
  std::array<double, terms> powers;
};

// interpolate at the interior chebyshev-lobatto nodes. the endpoints already
// come from the original waves, so store only (1 - x²) times a short polynomial.
const auto nodes = [] {
  std::array<node, terms> grid{};
  for (unsigned i = 0; i < terms; ++i) {
    grid[i].x = std::cos((i + 1) * std::numbers::pi / (terms + 1));
  }
  for (auto& [x, p] : grid) {
    p[0] = 1 / (1 - x * x);
    for (const auto& other : grid) {
      const double z = other.x;
      if (x == z) {
        continue;
      }
      for (unsigned j = terms - 1; j > 0; --j) {
        p[j] = (p[j - 1] - z * p[j]) / (x - z);
      }
      p[0] *= -z / (x - z);
    }
  }
  return grid;
}();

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

} // namespace

std::shared_ptr<const wavetable::residual> make_curve(
    const wavetable::cycle& first, const wavetable::cycle& second
) {
  const auto a = spectrum_of(first);
  const auto b = spectrum_of(second);
  std::array<coefficients, terms> spectra{};
  std::array<double, terms> energy{};
  for (unsigned h = 1; h < resolution / 2; ++h) {
    const auto curve = correction({a[h].real, a[h].imag}, {b[h].real, b[h].imag});
    for (unsigned i = 0; i < terms; ++i) {
      energy[i] += 2 * std::norm(curve[i]);
      spectra[i][h] = {float(curve[i].real()), float(curve[i].imag())};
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

  const unsigned storage = storage_size();
  auto result = std::make_shared<wavetable::residual>();
  result->data.resize(storage * count);
  result->stride = storage;
  for (unsigned i = 0; i < count; ++i) {
    bake(spectra[count - 1 - i], std::span(result->data).subspan(i * storage, storage));
  }
  return result;
}
} // namespace knf::table

namespace knf {

wavetable::cycle wavetable::materialize(
    const cycle& a, const cycle& b, mode kind, double t
) noexcept {
  using namespace table;
  if (kind == mode::step) {
    return t > .5 ? b : a;
  }
  if (t <= 0 || t >= 1) {
    return t <= 0 ? a : b;
  }
  cycle result;
  if (kind == mode::linear) {
    for (unsigned i = 0; i < resolution; ++i) {
      result[i] = float(a[i] + t * (double(b[i]) - a[i]));
    }
    return result;
  }

  const auto first = spectrum_of(a);
  const auto last = spectrum_of(b);
  coefficients work{};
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
