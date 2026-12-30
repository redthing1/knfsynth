#include "knf/dsp/effects/snare.hpp"
#include "check.hpp"
#include "knf/dsp/effects/effect.hpp"
#include "knf/dsp/signal.hpp"

#include <vector>

using namespace knf;
using namespace knf::dsp;

namespace {

struct hit {
  snare_state wires;
  control_values model = defaults(module_kind::snare);

  hit() {
    model[param::mix] = 100;
  }

  std::vector<float> play(
      std::vector<float> input,
      unsigned outlet = 0,
      unsigned block = quantum,
      double rate = 48000
  ) {
    sample_block left, listen;
    std::array audio{&left}, tap{&listen};
    for (unsigned i = 0; i < input.size(); i += block) {
      const auto size = std::min(block, unsigned(input.size()) - i);
      std::copy_n(input.data() + i, size, left.begin());
      wires.run(model, rate, {audio, {}, size, true, {outlet, tap}});
      std::copy_n((outlet ? listen : left).begin(), size, input.data() + i);
    }
    return input;
  }
};

std::vector<float> stroke(double strength, unsigned at = 0) {
  std::vector<float> x(5900);
  for (unsigned i = 0; i < 160; ++i) {
    const auto shape = std::sin(signal::pi * i / 160);
    x[at + i] = float(strength * shape * shape);
  }
  return x;
}

void contact() {
  hit kit;
  const auto ghost = stroke(.017, 1010);
  const auto quiet = kit.play(ghost);
  CHECK(std::ranges::all_of(quiet, [](float x) { return x == 0; }));
  CHECK(kit.wires.take_meter().head > .016);

  auto first = stroke(.28);
  const auto ringing = kit.play(first);
  const auto response = kit.wires.take_meter();
  CHECK(std::ranges::all_of(response.contact, [](double x) { return x > 0; }));
  CHECK(response.wires > .05);
  CHECK(!kit.wires.take_meter().wires);

  // the second stroke is below the gap but now catches moving wires.
  for (unsigned i = 0; i < first.size(); ++i) {
    first[i] += ghost[i];
  }
  kit.wires.reset();
  const auto roll = kit.play(first);
  CHECK(std::equal(roll.begin(), roll.begin() + 1010, ringing.begin()));
  double difference = 0;
  for (unsigned i = 1010; i < roll.size(); ++i) {
    difference = std::max(difference, std::abs(double(roll[i] - ringing[i])));
  }
  CHECK(difference > .005);
  kit.wires.reset();
  CHECK(kit.play(first, 1, 17) == roll);
}

void pickup() {
  const auto x = stroke(.52);
  const auto wet = hit{}.play(x);
  std::vector<double> sum(x.size());
  for (unsigned i = 0; i < limits::strands; ++i) {
    hit wire;
    wire.model[param::mix] = 0;
    const auto y = wire.play(x, 2 + i);
    for (unsigned n = 0; n < x.size(); ++n) {
      sum[n] += y[n];
    }
  }
  for (unsigned n = 0; n < x.size(); ++n) {
    CHECK(std::abs(sum[n] - wet[n]) < 1e-6);
  }
}

void widen() {
  hit kit;
  const auto x = stroke(.38);
  const auto wet = hit{}.play(x);
  sample_block left, right;
  std::array audio{&left, &right};
  for (unsigned i = 0; i < x.size(); i += quantum) {
    const auto n = std::min(quantum, unsigned(x.size()) - i);
    std::copy_n(x.data() + i, n, left.begin());
    right = left;
    const bool stereo = (i / quantum) % 5 != 0;
    kit.wires.run(kit.model, 48000, {std::span(audio).first(stereo ? 2 : 1), {}, n, false});
    CHECK(std::equal(left.begin(), left.begin() + n, wet.begin() + i));
    if (stereo) {
      CHECK(std::equal(right.begin(), right.begin() + n, left.begin()));
    }
  }
}

void sustained() {
  for (const double rate : {minimum_rate, 44100., 96000., maximum_rate}) {
    hit kit;
    kit.model[param::decay] = 800;
    kit.model[param::spread] = 0;
    kit.model[param::bite] = 100;
    std::vector<float> input(5300);
    for (unsigned i = 0; i < input.size(); ++i) {
      input[i] = float(std::sin(signal::tau * i * 1200 / rate));
    }
    for (const double tune : {1200., 150., 1200.}) {
      kit.model[param::tune] = tune;
      const auto output = kit.play(input, 0, quantum, rate);
      CHECK(std::ranges::all_of(output, [](float y) { return std::abs(y) < 2; }));
      CHECK(std::ranges::any_of(output, [](float y) { return std::abs(y) > .01; }));
    }
  }
}

} // namespace

void check_snare() {
  contact();
  pickup();
  widen();
  sustained();
}
