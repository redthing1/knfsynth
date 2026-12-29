#include "knf/dsp/effects/compressor.hpp"
#include "check.hpp"

using namespace knf;
using namespace knf::dsp;

namespace {

void transfer() {
  auto m = defaults(module_kind::compressor);
  m[param::threshold] = -20;
  m[param::ratio] = 4;
  const compression_curve curve(m);
  CHECK(curve.reduction(-23) == 0);
  CHECK(curve.reduction(-20) == .5625);
  CHECK(curve.reduction(-17) == 2.25);
  CHECK(curve.reduction(-8) == 9);
  m[param::ratio] = 1;
  CHECK(compression_curve(m).reduction(12) == 0);
}

struct test_signal {
  compressor unit;
  control_values m = defaults(module_kind::compressor);
  stereo input{}, key{}, tap{};

  test_signal() {
    m[param::threshold] = -24;
    m[param::ratio] = 4;
    m[param::cut] = 0;
    m[param::a] = 2;
    m[param::r] = 50;
  }

  void play(double rate, unsigned n, double level, bool listen = false) {
    key.left.fill(float(level));
    key.right.fill(float(-level));
    while (n) {
      const auto count = std::min(n, quantum);
      input.left.fill(.5f);
      input.right.fill(-.25f);
      unit.run(
          m,
          rate,
          {{input.left.data(), count}, {input.right.data(), count}, {tap.left, tap.right}},
          &key,
          listen
      );
      n -= count;
    }
  }
};

void linked(double rate) {
  test_signal s;
  s.m[param::trim] = 3;
  s.m[param::mix] = 50;
  // An antiphase key ducks both channels equally. Metering ignores
  // parallel mix and trim so level matching can set an absolute trim.
  s.play(rate, unsigned(rate), 1);
  CHECK(std::abs(s.tap.left[0] - .5 * signal::gain(-15)) < 1e-6);
  CHECK(std::abs(s.input.left[0] - .5 * (.5 + s.tap.left[0])) < 1e-6);
  CHECK(s.input.left[0] == -2 * s.input.right[0]);
  const auto meter = s.unit.take_meter();
  CHECK(std::abs(meter.reduction - 18) < .001);
  CHECK(std::abs(meter.detector - 1) < .001);
  CHECK(s.unit.take_meter().detector == 0);
  s.play(rate, quantum, 1, true);
  const auto settled = s.unit.take_meter();
  CHECK(std::abs(10 * std::log10(settled.dry_energy / settled.wet_energy) - 18) < .001);
  CHECK(s.tap.left[0] == 1 && s.tap.right[0] == -1);

  test_signal filtered;
  filtered.m[param::type] = 0;
  filtered.m[param::cut] = 120;
  filtered.play(rate, unsigned(rate), 1, true);
  CHECK(std::abs(filtered.tap.left[0]) < 1e-6);
  CHECK(std::abs(filtered.input.left[0] - .5) < .001);

  test_signal dry;
  dry.m[param::mix] = 0;
  dry.play(rate, unsigned(rate / 8), 1);
  CHECK(dry.input.left[0] == .5 && dry.input.right[0] == -.25);
  CHECK(dry.tap.left[0] < .1 && dry.unit.take_meter().reduction > 17);
}

double release(double rate, bool adaptive, double seconds) {
  test_signal s;
  s.m[param::type] = adaptive;
  s.play(rate, unsigned(rate * seconds), 1);
  s.play(rate, unsigned(rate * .12), 0);
  s.unit.take_meter();
  s.play(rate, 1, 0);
  return s.unit.take_meter().reduction;
}

} // namespace

void check_compressor() {
  transfer();
  for (const double rate : {8000., 44100., 96000., 192000.}) {
    linked(rate);
    const double hit = release(rate, true, .015);
    const double sustained = release(rate, true, .6);
    CHECK(hit < 2 && sustained > 6);
    CHECK(release(rate, false, .6) < .5);
  }
}
