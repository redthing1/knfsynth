#include "check.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/math/fft.hpp"

namespace {
using namespace knf;
using namespace knf::dsp;

// one exact number of cycles, deliberately off the interpolation grid.
constexpr unsigned samples = 4096;

auto spectrum(unsigned turns, double depth, double harmonic, double root = 100) {
  auto m = defaults(module_kind::fmo);
  m[param::feedback] = depth;
  m[param::harmonic] = harmonic;
  m[param::core] = root;
  m[param::phase] = 17.3;

  oscillator_bank bank;
  source_output out{};
  std::array<fft::bin, samples> bins{};
  const render_slice slice{48000, 48000. * turns / samples, 0, quantum};
  for (unsigned i = 0; i < samples; i += quantum) {
    bank.render({m, {}}, slice, nullptr, out);
    for (unsigned j = 0; j < quantum; ++j) {
      bins[i + j].real = out.audio[j] * (2.f / samples);
    }
  }
  fft::forward(bins);
  std::array<float, samples / 2> levels;
  for (unsigned i = 0; i < levels.size(); ++i) {
    levels[i] = std::hypot(bins[i].real, bins[i].imag);
  }
  return levels;
}

void return_harmonics() {
  const auto plain = spectrum(5, 0, 8);
  CHECK(std::abs(plain[5] - 1.) < 1.e-6);
  for (unsigned n = 1; n <= 8; ++n) {
    const auto tone = spectrum(5, 100, n);
    const auto high = spectrum(5, 100, n, 0);
    CHECK(high[5] < 1.e-6);
    CHECK(tone[5] > .75);
    CHECK(tone[5 * (n + 1)] > .04);
    if (n > 2) {
      CHECK(tone[5 * (n - 1)] > .04);
    }
    for (unsigned k = 0; k < tone.size(); ++k) {
      if (k != 5) {
        CHECK(std::abs(high[k] - tone[k]) < 1.e-6);
      }
      const unsigned h = k / 5;
      if (!k || k % 5 || ((h + 1) % n && (h - 1) % n)) {
        CHECK(tone[k] < 1.e-5);
      }
    }
  }
}

void upper_octaves() {
  for (unsigned turns : {61u, 131u, 257u, 547u, 1019u, 1873u}) {
    const auto tone = spectrum(turns, 91.7, 1.34);
    double folded = 0;
    for (unsigned k = 0; k < tone.size(); ++k) {
      if (!k || k % turns) {
        folded += tone[k] * tone[k];
      }
    }
    CHECK(tone[turns] > .7);
    CHECK(folded < 1.e-8);
  }
}
} // namespace

void check_operator() {
  operator_wave::prepare();
  return_harmonics();
  upper_octaves();
}
