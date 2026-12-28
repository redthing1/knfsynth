#include "check.hpp"
#include "knf/dsp/effects/resonator.hpp"

#include <vector>

namespace {

using namespace knf;
using namespace knf::dsp;

double energy(const modal_motion& motion) {
  double sum = 0;
  for (unsigned i = 0; i < limits::modes; ++i) {
    sum += motion.x[i] * motion.x[i] + motion.y[i] * motion.y[i];
  }
  return sum;
}

void moving_joint() {
  modal_motion a, b;
  a.x[1] = .7;
  const double initial = energy(a) + energy(b);

  modal_bridge bridge;
  for (unsigned n = 1; n <= 4096; ++n) {
    modal_joint u, v;
    for (unsigned i = 0; i < limits::modes; ++i) {
      u.add(i, signal::dice(17 * n + i), i + 1.);
      v.add(i, signal::dice(13 * n + i), (i + 1.) * 3.);
    }
    bridge.connect(u, v, n % 19, 8000);
    bridge.exchange(u, a, v, b);
    CHECK(std::abs(energy(a) + energy(b) - initial) < 1.e-12);
  }
  CHECK(std::abs(b.y[4]) > .001);
}

struct pair {
  control_values m = defaults(module_kind::body);
  drawing_data drawing;

  pair() {
    m[param::tune] = 330;
    m[param::decay] = 2600;
    m[param::ring_b] = 2600;
    m[param::coupling] = 4;
    m[param::position] = 50;
    m[param::mix] = 100;

    mode_shape shape;
    shape.levels[0] = 1;
    drawing = make_drawing(shape);
  }
};

void complementary_modes() {
  pair rig;
  rig.m[param::tune] = 174;
  rig.m[param::mode] = 2;
  rig.m[param::partner] = 2;
  rig.m[param::interval] = 12 * std::log2(1.594);
  rig.m[param::ring_b] = 2080;

  // the plate's first two modes line up with modes two and four
  // on the drum. both shapes follow the same key changes.
  const auto& shape = drawing_as<mode_shape>(rig.drawing);
  for (int key : {48, 60, 77}) {
    const resonator_tuning drum(rig.m, key);
    const auto plate = drum.companion(rig.m);
    CHECK(std::abs(drum.mode(shape, 1).frequency - plate.mode(shape, 0).frequency) < 1.e-8);
    CHECK(std::abs(drum.mode(shape, 3).frequency - plate.mode(shape, 1).frequency) < .5);
    CHECK(plate.mode(shape, 0).decay == 2080);
  }
}

void matched_modes(double rate) {
  pair rig;
  resonator_state state;
  std::vector<float> a(unsigned(.27 * rate)), b(a.size());
  a[0] = float(.0005 * rate / signal::reference_rate);
  state.run({rig.m, rig.drawing}, 60, rate, a, resonator_state::listen_b, b);

  // at low excitation an ideal pair has a known solution. the second
  // response is in quadrature, and all energy crosses at 125 ms.
  for (unsigned i = 0; i < a.size(); i += 17) {
    const double t = i / rate;
    const double phase = signal::tau * rig.m.tune() * t;
    const double transfer = signal::pi * rig.m.coupling() * t;
    const double gain = .0005 * .123 * .91 * std::exp(-6.907755 * t / 2.6);
    CHECK(std::abs(a[i] / gain - std::sin(phase) * std::cos(transfer)) < 1.e-6);
    CHECK(std::abs(b[i] / gain - std::cos(phase) * std::sin(transfer)) < 1.e-6);
  }

  // steering the same strike to the other side must reverse the two taps.
  rig.m[param::aim] = 100;
  std::vector<float> reverse(a.size());
  reverse[0] = float(.0005 * rate / signal::reference_rate);
  resonator_state{}.run({rig.m, rig.drawing}, 60, rate, reverse);
  CHECK(reverse == b);
}

void damper() {
  auto response = [](param control, double value, unsigned start, unsigned end) {
    pair rig;
    resonator_state state;
    std::vector<float> result(300 * 48);
    result.front() = .1f;
    const auto run = [&](unsigned first, unsigned last) {
      state.run(
          {rig.m, rig.drawing},
          60,
          48000,
          std::span(result).subspan(48 * first, 48 * (last - first))
      );
    };

    const double initial = rig.m[control];
    run(0, start);
    rig.m[control] = value;
    run(start, end);
    rig.m[control] = initial;
    run(end, 300);
    return result;
  };
  const auto returned = [](const auto& samples) {
    double power = 0;
    for (unsigned i = 240 * 48; i < 260 * 48; ++i) {
      power += samples[i] * samples[i];
    }
    return power;
  };

  // B holds the strike at 125 ms, A holds it at 250 ms. only the
  // earlier touch can substantially change the first return to A.
  const auto open = response(param::felt, 0, 0, 0);
  const double full = returned(open);
  CHECK(full > .001);
  CHECK(returned(response(param::felt, 92, 120, 198)) < .002 * full);
  CHECK(returned(response(param::felt, 92, 237, 290)) > .9 * full);
  CHECK(returned(response(param::coupling, 0, 125, 290)) < .001 * full);
  CHECK(response(param::aim, 100, 80, 160) == open);
}

} // namespace

void check_bridge() {
  moving_joint();
  complementary_modes();
  for (double rate : {8000., 44100., 48000., 96000., 192000., 384000.}) {
    matched_modes(rate);
  }
  damper();
}
