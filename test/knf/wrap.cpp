#include "knf/dsp/sources/wrap.hpp"
#include "check.hpp"
#include "knf/dsp/sources/source.hpp"

namespace {
using namespace knf;
using namespace knf::dsp;

void folded_intervals() {
  wrap_cycle dry, shaped;
  dry.set({1, .5, 0, 0}, 0, 0);
  for (unsigned multiple : {3u, 5u}) {
    shaped.set({double(multiple), .5, 1, 0}, 0, 0);
    const double sign = multiple == 3 ? -1. : 1.;
    for (double hz : {110., 2100., 3300.}) {
      const double step = hz / 48000;
      for (unsigned i = 0; i < 1024; ++i) {
        const double p = double(i) / 1024;
        const auto target = dry.read(signal::fraction(p * multiple), step * multiple, {});
        CHECK(std::abs(shaped.read(p, step, {}) - sign * target) < 1.e-9);
      }
    }
  }
}

// cross 3x halfway through a ramp. the first wrap on either side
// of the boundary must sound the same if a host divides the block.
auto sweep(unsigned block) {
  auto m = defaults(module_kind::wrap);
  m[param::width] = 38;
  m[param::unison] = 4;
  oscillator_bank bank;
  source_output out{};
  std::array<float, quantum * 2> result{};
  for (unsigned i = 0; i < result.size(); i += quantum) {
    m[param::turns] = 3 + (i ? 1 : -1) * (2. / 15);
    m[param::symmetry] = i ? 53 : 47;
    for (unsigned j = 0; j < quantum; j += block) {
      const auto n = std::min(block, quantum - j);
      const render_slice slice{48000, 520, 0, n, j, quantum - j - n};
      bank.render({m, {}}, slice, nullptr, out);
      std::copy_n(out.audio.begin(), n, result.begin() + i + j);
    }
  }
  return result;
}
} // namespace

void check_wrap() {
  folded_intervals();
  const auto full = sweep(quantum);
  for (unsigned block : {1u, 7u, 17u}) {
    const auto cut = sweep(block);
    for (unsigned i = 0; i < full.size(); ++i) {
      CHECK(std::abs(full[i] - cut[i]) < 1.e-6);
    }
  }
}
