#include "knf/dsp/effects/lift.hpp"
#include "check.hpp"

using namespace knf;
using namespace knf::dsp;

namespace {

struct reading {
  double level, solo;
  std::array<double, 3> gain;
};

reading tone(control_values m, double rate, double hz, double db, unsigned band) {
  lift unit;
  stereo data, tap;
  double input = 0, output = 0, solo = 0;
  for (unsigned frame = 0; frame < rate; frame += quantum) {
    for (unsigned i = 0; i < quantum; ++i) {
      data.left[i] = float(signal::gain(db) * std::sin(signal::tau * hz * (i + frame) / rate));
      data.right[i] = -.5f * data.left[i];
    }
    const auto before = data.left;
    unit.run(m, rate, {data.left, data.right, {tap.left, tap.right}}, 2 + band);
    for (unsigned i = 0; i < quantum; ++i) {
      CHECK(data.left[i] == -2 * data.right[i]);
      CHECK(tap.left[i] == -2 * tap.right[i]);
      if (!m.mix() || (!m.up() && !m.down() && !m.low() && !m.mid() && !m.high())) {
        CHECK(before[i] == data.left[i]);
      }
      if (frame >= rate * .75) {
        input += before[i] * before[i];
        output += data.left[i] * data.left[i];
        solo += tap.left[i] * tap.left[i];
      }
    }
  }
  const auto meter = unit.take_meter();
  CHECK(meter.dry_energy > 0 && meter.wet_energy > 0);
  CHECK(unit.take_meter().dry_energy == 0);
  return {10 * std::log10(output / input), 10 * std::log10(solo / input), meter.gain};
}

} // namespace

void check_lift() {
  auto m = defaults(module_kind::lift);
  m[param::mix] = 100;
  for (const double rate : {44100., 96000.}) {
    unsigned i = 0;
    for (const double hz : {48., 720., 9600.}) {
      const auto soft = tone(m, rate, hz, -46, i);
      const auto loud = tone(m, rate, hz, -4, i);
      CHECK(soft.gain[i] <= 18 && soft.level > 9 && soft.solo > 9);
      CHECK(loud.gain[i] < -8 && loud.level < -8 && loud.solo < -8);
      CHECK(tone(m, rate, hz, -84, i).level == 0);
      ++i;
    }
  }
  m[param::mix] = 0;
  m[param::low] = 12;
  m[param::trim] = -6;
  CHECK(tone(m, 48000, 300, -8, 0).level == 0);
  m[param::mix] = 100;
  m[param::up] = m[param::down] = m[param::trim] = m[param::low] = 0;
  CHECK(tone(m, 48000, 300, -8, 0).solo < -20);
  m[param::bass] = 740;
  CHECK(tone(m, 48000, 300, -8, 0).solo > -1);
  m[param::mid] = 6;
  m[param::bass] = 120;
  CHECK(std::abs(tone(m, 48000, 600, -20, 1).level - 6) < .1);
}
