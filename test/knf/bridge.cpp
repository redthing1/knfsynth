#include "check.hpp"
#include "knf/dsp/effects/resonator.hpp"

#include <initializer_list>
#include <tuple>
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

void pressure_nodes() {
  const auto at = [](surface s, unsigned i, double x, double width = 0) {
    return contact_weight(s, i, x, width);
  };
  CHECK(at(surface::string, 0, .5) == 1);
  CHECK(at(surface::string, 1, .5) < 1.e-12);
  CHECK(at(surface::string, 1, .5, .5) == .5);
  CHECK(at(surface::plate, 3, .5) == 1);
  CHECK(at(surface::bell, 0, .25) < 1.e-12);
  CHECK(at(surface::bell, 2, .25) > .49);
  CHECK(at(surface::drum, 0, 0) == 1);
  CHECK(at(surface::drum, 1, 0) == 0);
  CHECK(at(surface::drum, 3, 0) == 1);
  CHECK(at(surface::drum, 3, .43565) < 1.e-8);

  // a broad hand is the average over its footprint, including off-centre touches.
  for (surface shape : {surface::string, surface::plate, surface::drum, surface::bell}) {
    for (unsigned i = 0; i < limits::modes; ++i) {
      for (double x : {0., .23, .5, .93, 1.}) {
        const double expected = at(shape, i, x, .72);
        const bool wraps = shape == surface::bell;
        const double start = wraps ? x - .36 : std::max(0., x - .36);
        const double end = wraps ? x + .36 : std::min(1., x + .36);
        double sum = 0;
        for (unsigned j = 0; j < 256; ++j) {
          const double pos = start + (end - start) * ((j + .5) / 256);
          sum += at(shape, i, pos - std::floor(pos));
        }
        CHECK(std::abs(expected - sum / 256) < .0002);
      }
    }
  }
}

void move_mallet(double rate) {
  pair rig;
  rig.m[param::mode] = 2;
  rig.m[param::partner] = 1;
  rig.m[param::aim] = 50;
  rig.m[param::coupling] = 0;
  rig.m[param::pickup] = 50;
  rig.m[param::strike_map] = 1;
  rig.m[param::position] = 0;
  mode_shape shape;
  shape.levels.fill(1);
  rig.drawing = make_drawing(shape);

  // the centre of a drum lines up with the fixed end of its companion string.
  resonator_state hit;
  std::array<float, 1> pulse{.01f};
  hit.run({rig.m, rig.drawing}, 60, rate, pulse);
  modal_energy first;
  hit.measure(first);
  for (unsigned i = 0; i < limits::modes; ++i) {
    CHECK((first.a[i] > 0) == (i == 0 || i == 3));
    CHECK(first.b[i] == 0);
  }

  // moving and widening the tip between hits leaves the stored motion alone.
  auto still = hit;
  std::array<float, 96> reference{}, moved{};
  still.run({rig.m, rig.drawing}, 60, rate, reference);
  rig.m[param::position] = 50;
  rig.m[param::mallet] = 55;
  hit.run({rig.m, rig.drawing}, 60, rate, moved);
  CHECK(reference == moved);

  pulse[0] = .01f;
  hit.run({rig.m, rig.drawing}, 60, rate, pulse);
  modal_energy second;
  hit.measure(second);
  CHECK(second.a[1] > 0 && second.b[0] > 0);
  CHECK(second.b[1] < 1.e-24);
  CHECK(second.b[2] < second.b[0] * .2);
}

void strike_bars(double rate) {
  pair rig;
  rig.m[param::strike_map] = unsigned(strike_map::bars);
  rig.m[param::coupling] = 0;
  mode_shape shape;
  shape.levels.fill(1);
  rig.drawing = make_drawing(shape);

  resonator_state played;
  rig.m[param::position] = 5;
  std::array<float, 1> pulse{.05f};
  played.run({rig.m, rig.drawing}, 60, rate, pulse);
  auto fixed = played;
  std::array<float, 128> moved{}, still{};
  fixed.run({rig.m, rig.drawing}, 60, rate, still);
  rig.m[param::position] = 55;
  played.run({rig.m, rig.drawing}, 60, rate, moved);
  CHECK(moved == still);

  pulse[0] = .05f;
  played.run({rig.m, rig.drawing}, 60, rate, pulse);
  modal_energy ringing;
  played.measure(ringing);
  for (unsigned i = 0; i < limits::modes; ++i) {
    CHECK((ringing.a[i] > 0) == (i == 0 || i == 4));
  }
}

void touch_after_attack(double rate) {
  pair rig;
  rig.m[param::coupling] = 0;
  rig.m[param::position] = 23;
  rig.m[param::damp] = 0;
  mode_shape shape;
  shape.levels.fill(1);
  rig.drawing = make_drawing(shape);

  resonator_state open;
  std::vector<float> pulse(unsigned(.02 * rate));
  pulse[0] = .0005f;
  open.run({rig.m, rig.drawing}, 60, rate, pulse);
  auto stopped = open;
  const auto decay = [&](resonator_state& state) {
    std::fill(pulse.begin(), pulse.end(), 0);
    state.run({rig.m, rig.drawing}, 60, rate, pulse);
    modal_energy measured;
    state.measure(measured);
    return measured.a;
  };

  const auto ringing = decay(open);
  rig.m[param::press] = 50;
  const auto touched = decay(stopped);
  for (unsigned i = 0; i < limits::modes; ++i) {
    CHECK(ringing[i] > 0);
    const double kept = i % 2 ? 1 : std::exp(-2 * .02 * 60);
    CHECK(std::abs(touched[i] / ringing[i] - kept) < 1.e-7);
  }

  rig.m[param::press] = 0;
  const auto lifted = decay(stopped);
  CHECK(lifted[0] < touched[0]);
  CHECK(lifted[1] == decay(open)[1]);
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

void air_pickup(double rate) {
  pair rig;
  mode_shape shape;
  shape.levels[0] = shape.levels[1] = 1;
  shape.group[0] = 0;
  rig.drawing = make_drawing(shape);
  rig.m[param::position] = 29;
  rig.m[param::air_width] = 129;

  const auto strike = [&](std::initializer_list<double> path, unsigned outlet, unsigned chunk) {
    resonator_state z;
    const unsigned span = unsigned(.0173 * rate);
    std::vector<float> sound(span * path.size()), tap(sound.size());
    sound[0] = .1f;
    unsigned start = 0;
    for (const double mix : path) {
      rig.m[param::air] = mix;
      const unsigned end = start + span;
      for (unsigned i = start; i < end; i += chunk) {
        const auto n = std::min(chunk, end - i);
        z.run(
            {rig.m, rig.drawing},
            60,
            rate,
            std::span(sound).subspan(i, n),
            outlet,
            std::span(tap).subspan(i, n)
        );
      }
      start = end;
    }
    return std::tuple{z, sound, tap};
  };
  auto [plain, dry, low] = strike({0}, 1, 67);
  auto [air, wet, kept] = strike({87}, 1, 41);
  CHECK(kept == low);
  CHECK(wet != dry);
  const auto [split, same, high] = strike({87}, 2, 109);
  CHECK(high != std::get<2>(strike({0}, 2, 109)));
  for (std::size_t i = 0; i < wet.size(); ++i) {
    CHECK(std::abs(same[i] - wet[i]) < 1e-7);
  }

  // A swell that passes through silence must stay on the same clock.
  const auto path = {0., 83., 14., 0., 77.};
  const auto movement = std::get<1>(strike(path, 0, 129));
  const auto small = std::get<1>(strike(path, 0, 13));
  for (std::size_t i = 0; i < movement.size(); ++i) {
    CHECK(std::abs(movement[i] - small[i]) < 1e-7);
  }

  // The moving pickup leaves the actual exchange between A and B alone.
  modal_energy before{}, after{};
  plain.measure(before);
  air.measure(after);
  CHECK(before.a == after.a);
  CHECK(before.b == after.b);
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
  pressure_nodes();
  for (double rate : {8000., 44100., 48000., 96000., 192000., 384000.}) {
    matched_modes(rate);
    move_mallet(rate);
    strike_bars(rate);
    touch_after_attack(rate);
    air_pickup(rate);
  }
  damper();
}
