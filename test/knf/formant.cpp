#include "knf/dsp/sources/formant.hpp"
#include "check.hpp"
#include "knf/dsp/sources/source.hpp"

namespace {
using namespace knf;
using namespace knf::dsp;

void tracking() {
  auto m = defaults(module_kind::formant);
  m[param::centre] = 5.5;
  m[param::bandwidth] = 2;

  const double middle = signal::hz(60);
  for (double pitch : {middle / 2, middle, middle * 2}) {
    for (double follow : {0., 50., 100.}) {
      m[param::tracking] = follow;
      m[param::width_track] = 100 - follow;
      const formant_packet band(m, pitch, pitch / 48000);
      const double centre = 5.5 * middle * std::pow(pitch / middle, follow * .01);
      const double width = 2 * middle * std::pow(pitch / middle, 1 - follow * .01);
      CHECK(std::abs(band.centre * pitch - centre) < 1.e-8);
      CHECK(std::abs(band.bandwidth() * pitch - width) < 1.e-8);
    }
  }
}

void spectrum() {
  constexpr unsigned n = 2048;
  const formant_packet idle(formant_state{}, .1);
  CHECK(idle.read(.25) == 0);
  auto m = defaults(module_kind::formant);
  m[param::core] = 0;
  m[param::centre] = 8;
  m[param::bandwidth] = 2;
  const formant_packet peak(m, 110, 110. / 48000);
  CHECK(std::abs(peak.harmonic(7) / peak.harmonic(8) - .5) < 1.e-10);
  CHECK(std::abs(peak.harmonic(9) / peak.harmonic(8) - .5) < 1.e-10);

  // reconstruct with only the allowed harmonics. an unwindowed reset,
  // folded overtone or dc term leaves energy outside this projection.
  const auto compare = [&](unsigned periods, double centre, double width) {
    const double step = double(periods) / n;
    m[param::centre] = centre;
    m[param::bandwidth] = width;
    const formant_packet band(m, 48000 * step, step);
    std::array<double, n> reference{};
    for (unsigned k = 1; k * step <= .49; ++k) {
      const double amplitude = band.harmonic(k);
      for (unsigned i = 0; i < n; ++i) {
        reference[i] += amplitude * std::sin(signal::tau * k * i * step);
      }
    }

    double energy = 0, error = 0;
    for (unsigned i = 0; i < n; ++i) {
      const double value = band.read(signal::fraction(step * i));
      const double delta = value - reference[i];
      energy += value * value;
      error += delta * delta;
    }
    CHECK(energy > .01 * n);
    CHECK(error < 1.e-10 * energy);
    return energy;
  };
  const double whole = compare(23, 6, .8);
  CHECK(std::abs(compare(23, 6.5, .8) / whole - 1) < .0001);
  compare(11, 31.6, 24);
  compare(109, 9.27, 3.8);
  compare(457, 12.1, 1.2);
  compare(943, 4.3, 8);
}

void moving_band() {
  auto scan = [](unsigned block, bool pm) {
    auto m = defaults(module_kind::formant);
    m[param::tracking] = 43;
    m[param::width_track] = 0;
    m[param::width] = 15;
    m[param::unison] = 4;
    oscillator_bank bank;
    source_output out{};
    std::array<float, quantum * 16> result{};
    for (unsigned i = 0; i < result.size(); i += quantum) {
      const double t = double(i) / result.size();
      m[param::centre] = 1 + 23 * t;
      m[param::bandwidth] = .6 + 11 * t;
      m[param::core] = 45 * (1 - t);
      for (unsigned j = 0; j < quantum; j += block) {
        const auto n = std::min(block, quantum - j);
        const render_slice slice{48000, 130 + 760 * t, 0, n, j, quantum - j - n};
        source_input input;
        input.clear(n);
        for (unsigned k = 0; k < n; ++k) {
          input.phase[k] = float(.35 * std::sin(signal::tau * 3 * (i + j + k) / quantum));
        }
        bank.render({m, {}}, slice, pm ? &input : nullptr, out);
        std::copy_n(out.audio.begin(), n, result.begin() + i + j);
      }
    }
    return result;
  };
  for (bool pm : {false, true}) {
    const auto full = scan(quantum, pm);
    for (unsigned block : {1u, 17u}) {
      const auto split = scan(block, pm);
      for (unsigned i = 0; i < full.size(); ++i) {
        CHECK(std::abs(full[i] - split[i]) < 1.e-6);
      }
    }
  }
}
} // namespace

void check_formant() {
  tracking();
  spectrum();
  moving_band();
}
