#include "knf/dsp/effects/string.hpp"
#include "check.hpp"
#include "knf/dsp/channels.hpp"
#include "knf/dsp/signal.hpp"

#include <complex>
#include <type_traits>
#include <vector>

using namespace knf;
using namespace knf::dsp;

namespace {

void check_pick(double rate, double damp) {
  constexpr double hz = 293.66477;
  auto m = defaults(module_kind::string);
  m[param::tune] = hz / 2;
  m[param::decay] = 650;
  m[param::damp] = damp;
  m[param::position] = 25;

  // change position on a ringing note, without another excitation.
  std::vector<float> audio(unsigned(.42 * rate));
  audio.front() = .15f;
  string_state state;
  const auto split = unsigned(.18 * rate);
  state.run(m, 72, rate, std::span(audio).first(split));
  m[param::position] = 50;
  state.run(m, 72, rate, std::span(audio).subspan(split));

  const string_tuning tuning(m, 72, rate);
  const auto root = tuning.partial(1, rate);
  CHECK(std::abs(root.frequency - hz) < .001);
  CHECK(std::abs(root.decay_ms - 650) < .1);
  CHECK(root.strength > .999);
  CHECK(tuning.partial(2, rate).strength < .01);
  CHECK(tuning.partial(3, rate).strength > .99);

  const auto component = [&](unsigned start, unsigned harmonic) {
    std::complex<double> value{};
    const auto size = unsigned(.065 * rate);
    for (unsigned i = 0; i < size; ++i) {
      const double window = 1 - std::cos(signal::tau * i / (size - 1));
      const double angle = signal::tau * hz * harmonic * (i + start) / rate;
      value += window * audio[i + start] * std::polar(1., -angle);
    }
    return value;
  };

  // going from a quarter to the centre raises the fundamental by sqrt(2).
  // comparing complex amplitudes also catches detuning as the pick moves.
  const auto before = unsigned(.08 * rate);
  const auto after = unsigned(.31 * rate);
  const auto fundamental = component(after, 1);
  const double fall = std::pow(.001, (after - before) / (.65 * rate));
  const auto gain = fundamental / component(before, 1);
  CHECK(std::abs(gain / (std::sqrt(2.) * fall) - 1.) < .01);
  CHECK(std::abs(component(after, 2) / fundamental) < .012);

  const double third = std::abs(component(after, 3) / fundamental);
  if (damp == 0) {
    CHECK(third > .97 && tuning.partial(3, rate).decay_ms > 645);
  } else {
    CHECK(third < .001 && tuning.partial(3, rate).decay_ms < 110);
  }
}

void check_history() {
  static_assert(!std::is_copy_assignable_v<string_state>);
  static_assert(std::is_nothrow_swappable_v<string_state>);
  string_state reference;
  channels<string_state> initial, next;
  initial.prepare<string_state>(1);
  next.prepare<string_state>(1);
  auto m = defaults(module_kind::string);
  m[param::tune] = 24;
  m[param::decay] = 10000;
  m[param::position] = 50;

  // widen before a full period has elapsed. compare with a stereo note from
  // the outset, including a graph transfer, a wrap and a large pitch slide.
  constexpr double rate = 384000;
  std::array<float, 64> a, b;
  for (unsigned block = 0; block < 700; ++block) {
    if (block == 117) {
      next.inherit(0, initial);
    }
    auto& live = (block < 117 ? initial : next).get<string_state>(0);
    if (block == 330) {
      m[param::tune] = 6000;
      m[param::position] = 2;
      m[param::damp] = 100;
    }
    const bool stereo = block >= 70;
    a.fill(0);
    if (block < 12) {
      a[5] = .5f;
    }
    b = a;
    if (block == 87) {
      b[4] = -1;
    }
    auto left = a, right = b;
    reference.run(m, 60, rate, left, right);

    auto other = stereo ? std::span<float>(b) : std::span<float>{};
    live.run(m, 60, rate, std::span(a).first(11), other.first(stereo ? 11 : 0));
    live.run(m, 60, rate, std::span(a).subspan(11), other.subspan(stereo ? 11 : 0));
    CHECK(a == left && (!stereo || b == right));
  }

  next.reset(0);
  auto& live = next.get<string_state>(0);
  m[param::tune] = 24;
  for (unsigned block = 0; block < 260; ++block) {
    a.fill(0);
    b.fill(0);
    live.run(m, 60, rate, a, b);
    for (unsigned i = 0; i < a.size(); ++i) {
      CHECK(a[i] == 0 && b[i] == 0);
    }
  }
}

void check_sustained_driver() {
  auto m = defaults(module_kind::string);
  m[param::tune] = 1200;
  m[param::decay] = 10000;
  m[param::position] = 50;
  m[param::damp] = 0;
  string_state state;
  std::array<float, 160> block;
  for (unsigned step = 0; step < 75; ++step) {
    const double gain = step < 35 ? .7 : 14.;
    for (unsigned i = 0; i < block.size(); ++i) {
      block[i] = float(gain * std::sin(signal::tau * i / 40));
    }
    state.run(m, 60, 48000, block);
    for (float x : block) {
      CHECK(std::isfinite(x) && std::abs(x) < 2.76);
    }
    if (step == 34 || step == 74) {
      const auto peak = *std::max_element(block.begin(), block.end());
      CHECK(peak > .8 && peak < 1.01);
    }
  }
}

} // namespace

void check_string() {
  for (double rate : {8000., 44100., 48000., 96000.}) {
    check_pick(rate, 0);
    check_pick(rate, 95);
  }
  check_history();
  check_sustained_driver();
}
