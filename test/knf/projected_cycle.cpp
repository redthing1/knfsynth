#include "check.hpp"
#include "knf/dsp/sources/formant.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/math/fft.hpp"

#include <array>
#include <cmath>

namespace {
using namespace knf;
using namespace knf::dsp;

constexpr unsigned size = 2048;
constexpr double rate = 48000, start_phase = .17;
using spectrum = std::array<fft::bin, size>;

double modulation(double phase) {
  return 2. / signal::tau * std::sin(3 * signal::tau * phase);
}

// sweep a single period slowly enough to separate the intended sidebands
// from the ones that would fold at playing speed.
spectrum reference(const auto& wave) {
  spectrum bins{};
  for (unsigned i = 0; i < size; ++i) {
    const double t = double(i) / size;
    const double phase = signal::fraction(start_phase + t + modulation(t));
    bins[i].real = float(wave(phase) / size);
  }
  fft::forward(bins);
  return bins;
}

void compare(spectrum& played, const spectrum& target, unsigned turns) {
  fft::forward(played);
  double power = 0, error = 0;
  for (unsigned i = 0; i <= size * 3 / 8; ++i) {
    const auto expected = i % turns ? fft::bin{} : target[i / turns];
    const double x = played[i].real - expected.real;
    const double y = played[i].imag - expected.imag;
    power += expected.real * expected.real + expected.imag * expected.imag;
    error += x * x + y * y;
  }
  CHECK(power > .001);
  CHECK(error < 1.e-4 * power);
}

void check_cycle(module_view model, unsigned turns, const spectrum& target) {
  const double step = double(turns) / size;
  auto m = model.values;
  m[param::width] = 0;
  m[param::phase] = start_phase * 100;

  // the same trajectory reached through phase offsets or changes in speed.
  for (bool fm : {false, true}) {
    oscillator_bank bank;
    source_output out{};
    source_input input;
    spectrum played{};
    for (unsigned start = 0; start < 2 * size; start += quantum) {
      input.clear(quantum);
      for (unsigned i = 0; i < quantum; ++i) {
        const double t = step * (start + i);
        if (fm) {
          input.frequency[i] = float(modulation(t + step) - modulation(t));
        } else {
          input.phase[i] = float(modulation(t));
        }
      }

      bank.render({m, model.drawing}, {rate, rate * step, 0, quantum}, &input, out);
      if (start >= size) {
        for (unsigned i = 0; i < quantum; ++i) {
          played[start + i - size].real = out.audio[i] / size;
        }
      }
    }
    compare(played, target, turns);
  }
}
} // namespace

void check_projected_cycle() {
  const auto m = defaults(module_kind::formant);
  for (unsigned turns : {45u, 75u, 179u}) {
    const double step = double(turns) / size;
    const formant_packet band(m, rate * step, step);
    check_cycle({m, {}}, turns, reference([&](double t) { return band.read(t); }));
  }
}
