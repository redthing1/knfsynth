#include "knf/dsp/sources/operator.hpp"

#include "knf/dsp/signal.hpp"
#include "knf/patch/table/reconstruction.hpp"
#include "knf/patch/table/spectrum.hpp"

#include <algorithm>
#include <array>
#include <bit>
#include <cmath>
#include <vector>

namespace knf::dsp {
namespace {

constexpr unsigned returns = unsigned(port(module_kind::fmo, "harmonic")->maximum);
constexpr unsigned steps = 24, columns = steps + 1;
constexpr unsigned samples = 1024;
constexpr unsigned resolution = 4 * samples;

// for return n, solve q = p + depth * sin(n q) / n. folding n p to a
// half-cycle leaves one common inverse for all the return harmonics.
// start at pi to stay on the rising branch even past unit feedback.
double displacement(double phase, double depth) noexcept {
  if (!phase && depth <= 1) {
    return 0;
  }
  double angle = signal::pi;
  for (unsigned i = 0; i < 14; ++i) {
    const double error = angle - depth * std::sin(angle) - phase;
    if (std::abs(error) < 1e-12) {
      break;
    }
    angle -= error / (1 - depth * std::cos(angle));
  }
  return (angle - phase) / signal::tau;
}

// the phase offset repeats n times in each carrier cycle. expand its
// complex rotation once. term k then contributes at n*k + 1, and at
// n*k - 1 with opposite sign. no resampling across a pitched edge.
double render_cycle(
    std::span<const double> shift,
    unsigned n,
    const wavetable::layout& layout,
    std::span<float> dest
) noexcept {
  const unsigned stride = std::bit_floor(n);
  const unsigned length = resolution / stride;
  std::array<fft::bin, resolution> rotation;
  const auto [jump, start] = signal::sine.quadrature(shift[0] / n);
  rotation[0] = {float(start), 0};
  rotation[length / 2] = {1, 0};
  for (unsigned i = 1; i < length / 2; ++i) {
    const auto [sine, cosine] = signal::sine.quadrature(shift[i * stride] / n);
    // remove the step at phase zero. put its exact coefficients back
    // below so the high harmonics cannot fold onto the low ones.
    const double saw = jump * (1 - 2. * i / length);
    rotation[i] = {float(cosine), float(sine - saw)};
    rotation[length - i] = {float(cosine), -float(sine - saw)};
  }
  fft::forward(std::span(rotation).first(length));

  std::array<fft::bin, samples / 2> spectrum{};
  spectrum[1].imag = rotation[0].real / length;
  for (unsigned k = 1; n * k <= samples / 2; ++k) {
    const unsigned centre = n * k;
    const double edge = jump / (signal::pi * k);
    if (centre + 1 < spectrum.size()) {
      spectrum[centre + 1].imag += float(rotation[k].real / length + edge);
    }
    spectrum[centre - 1].imag -= float(rotation[length - k].real / length - edge);
  }

  // keep the same energy as the plain sine. the player can take out
  // the fundamental without changing the level of any other partial.
  double power = 0;
  for (unsigned h = 1; h < spectrum.size(); ++h) {
    power += spectrum[h].imag * spectrum[h].imag;
  }
  const double gain = 1 / std::sqrt(power);
  const double root = spectrum[1].imag * gain;
  spectrum[0] = spectrum[1] = {};
  for (auto& bin : spectrum) {
    bin.imag *= float(-.5 * gain);
  }
  table::bake(spectrum, dest, layout);
  return root;
}

struct cycles {
  wavetable::layout layout{samples, {}};
  std::array<double, returns * columns> roots{};
  std::vector<float> data;

  cycles() : data(roots.size() * layout.stride) {
    roots.fill(1);
    std::array<double, resolution / 2 + 1> shift;
    for (unsigned j = 1; j <= steps; ++j) {
      const double depth = j * (1.6 / steps);
      for (unsigned i = 0; i < shift.size(); ++i) {
        const double phase = i * (signal::tau / resolution);
        shift[i] = displacement(phase, depth);
      }
      for (unsigned n = 1; n <= returns; ++n) {
        const unsigned row = (n - 1) * columns + j;
        auto dest = std::span(data).subspan(row * layout.stride, layout.stride);
        roots[row] = render_cycle(shift, n, layout, dest);
      }
    }
  }

  wavetable::layout::pass limit(double step) const noexcept {
    return layout.available(.475 / std::max(.0001, std::abs(step)), samples / 2 - 1);
  }
};

const cycles& bank() {
  static const cycles waves;
  return waves;
}

} // namespace

void operator_wave::prepare() {
  (void)bank();
}

projection_band operator_wave::range(const control_values& m, double rate) noexcept {
  return {rate, m.feedback() ? double(bank().limit(rate).wide->harmonics) : 1.};
}

operator_wave::operator_wave(
    operator_state& from,
    const control_values& m,
    const render_slice& slice,
    bool fresh,
    std::span<const phase_motion> motion,
    const projected_cycle* projection
) noexcept
    : modulation(motion) {
  const operator_state to{m.feedback() * (steps * .01), m.harmonic() - 1, m.core() * .01};
  if (fresh) {
    from = to;
  }
  const auto depth = slice.ramp_to(from.feedback, to.feedback);
  const auto harmonic = slice.ramp_to(from.harmonic, to.harmonic);
  const auto core = slice.ramp_to(from.core, to.core);
  stride = depth.step || harmonic.step || core.step;
  const auto& waves = bank();
  const unsigned count = stride ? slice.frames : 1;
  for (unsigned i = 0; i < count; ++i) {
    const auto read = [&](ramp value) {
      return projection ? projection->control(value, i) : value(i);
    };
    const double x = std::clamp(read(depth), 0., double(steps));
    const double y = std::clamp(read(harmonic), 0., double(returns - 1));
    const unsigned row = std::min(unsigned(y), returns - 2);
    const unsigned column = std::min(unsigned(x), steps - 1);
    const auto start = row * columns + column;
    const auto a = float(x - column), b = float(y - row);
    const auto root = [&](unsigned index) {
      return std::lerp(waves.roots[index], waves.roots[index + 1], double(a));
    };
    const double fundamental =
        read(core) * std::lerp(root(start), root(start + columns), double(b));
    shapes[i] = {
        x ? waves.data.data() + waves.layout.stride * start : nullptr,
        waves.layout.stride,
        a,
        b,
        fundamental
    };
  }
}

double operator_wave::shape::band(double phase, const wavetable::band& level) const noexcept {
  const auto at = cycle_kernel::locate(phase, level.length);
  const auto* start = first + level.offset - (wavetable::guard - 1) + at.sample();

  const auto row = [&](const float* data) {
    const auto a = cycle_windows<1>::load(data);
    return across ? a.mix(cycle_windows<1>::load(data + stride), across) : a;
  };
  auto window = row(start);
  if (down) {
    window = window.mix(row(start + columns * stride), down);
  }
  return cycle_kernel(at, table::reconstruction)(window);
}

double operator_wave::shape::read(double phase, wavetable::layout::pass pass) const noexcept {
  const double fundamental = root * signal::sine.wrapped(phase);
  if (!first || pass.wide->harmonics == 1) {
    return fundamental;
  }
  const double top = band(phase, *pass.wide);
  const double rest = pass.blend ? std::lerp(top, band(phase, pass.wide[-1]), pass.blend) : top;
  return fundamental + rest;
}

double operator_wave::sample(
    double phase, double rate, unsigned i, const projected_cycle::voice& send, double weight
) const noexcept {
  const auto& point = shapes[i * stride];
  double direct = 1;
  if (send.cycle) {
    const auto nominal = bank().limit(rate);
    const double upper = point.first ? nominal.wide->harmonics : 1.;
    direct = send.smooth(i, phase, rate, weight, upper, [&](double p) {
      return point.read(p, nominal);
    });
    if (!direct) {
      return 0;
    }
  }
  const auto movement = modulation.empty() ? 0. : modulation[i].shift;
  return direct * point.read(phase, bank().limit(rate + movement));
}

} // namespace knf::dsp
