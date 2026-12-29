#include "knf/dsp/effects/room.hpp"
#include "check.hpp"
#include "knf/dsp/block.hpp"
#include "knf/dsp/effects/pitch_shift.hpp"
#include "knf/dsp/signal.hpp"

#include <complex>
#include <vector>

using namespace knf;
using namespace knf::dsp;

namespace {
struct response {
  std::vector<float> left, right;

  response(room& processor, const control_values& m, double rate, bool strike = true)
      : left(unsigned(rate)), right(left.size()) {
    if (strike) {
      left[0] = 1;
    }
    processor.run(m, rate, {left, right});
  }

  double energy(unsigned start) const {
    double total = 0;
    for (auto i = start; i < left.size(); ++i) {
      total += left[i] * left[i] + right[i] * right[i];
    }
    return total;
  }
};

void check_decay() {
  room processor;
  auto m = defaults(module_kind::room);
  m[param::decay] = 800;
  m[param::damp] = 0;
  m[param::mix] = 100;
  m[param::width] = 100;
  constexpr unsigned rate = 48000;
  for (const double size : {0., 47., 100.}) {
    processor.reset();
    m[param::size] = size;
    const response pulse(processor, m, rate);
    const room_response space(m, rate);
    const unsigned start = space.lead + space.flight.front();
    CHECK(std::ranges::all_of(std::span(pulse.left).first(start), [](float x) {
      return x == 0;
    }));
    CHECK(std::abs(pulse.left[start]) > 1e-5);
    CHECK(std::ranges::any_of(pulse.right, [](float x) { return std::abs(x) > .001; }));

    // the remaining energy should drop 30 dB over half the decay time.
    const double loss = 10 * std::log10(pulse.energy(rate / 5) / pulse.energy(rate * 3 / 5));
    CHECK(std::abs(loss - 30) < 2);
  }

  processor.reset();
  CHECK(response(processor, m, rate, false).energy(0) == 0);
}

void check_placement() {
  room processor;
  auto m = defaults(module_kind::room);
  m[param::mix] = m[param::width] = 100;
  m[param::size] = 72;
  m[param::time] = 17;
  constexpr unsigned rate = 48000;
  const response original(processor, m, rate);

  m[param::position] = 73;
  m[param::distance] = 62;
  const room_response expected(m, rate);
  const auto& rays = expected.stage.early;
  std::array<std::vector<float>, 2> wet, early;
  for (auto* pair : {&wet, &early}) {
    for (auto& channel : *pair) {
      channel.resize(rate);
    }
  }
  wet[0][0] = 1;
  processor.reset();
  processor.run(
      m, rate, {wet[0], wet[1], {early[0], early[1]}}, nullptr, feedback_path::outlet + 1
  );
  const unsigned first = std::ranges::min(rays, {}, &room_stage::reflection::delay).delay;
  CHECK(first > expected.lead);
  CHECK(first < expected.lead + expected.flight.front());
  for (const auto& channel : early) {
    CHECK(std::ranges::all_of(std::span(channel).first(first), [](float x) { return x == 0; }));
    CHECK(std::abs(channel[first]) > .001);
  }
  // Placing the source adds only the wall returns. Bloom and the
  // recirculating body see exactly the same strike.
  for (unsigned i = 0; i < rate; ++i) {
    CHECK(std::abs(wet[0][i] - original.left[i] - early[0][i]) < 1e-6);
    CHECK(std::abs(wet[1][i] - original.right[i] - early[1][i]) < 1e-6);
  }
}

void check_bloom() {
  constexpr unsigned rate = 48000;
  auto m = defaults(module_kind::room);
  m[param::mix] = 100;
  m[param::decay] = 1200;
  m[param::damp] = 0;
  room space;
  const response plain(space, m, rate);

  m[param::bloom] = 100;
  space.reset();
  const response full(space, m, rate);
  // Distribute energy later in time while retaining the original decay.
  CHECK(full.energy(0) - full.energy(rate / 20) < .06 * plain.energy(0));
  CHECK(full.energy(rate / 10) > 1.5 * plain.energy(rate / 10));
  CHECK(std::abs(10 * std::log10(full.energy(0) / plain.energy(0))) < 1);
  CHECK(std::abs(10 * std::log10(full.energy(rate / 4) / full.energy(3 * rate / 4)) - 25) < 2);

  m[param::motion] = 75;
  space.reset();
  const response moving(space, m, rate);
  CHECK(moving.left != full.left);
  space.reset();
  CHECK(response(space, m, rate).left == moving.left);
  space.reset();
  CHECK(response(space, m, rate, false).energy(0) == 0);
}

void check_tail() {
  constexpr unsigned rate = 48000;

  struct octave final : feedback_path {
    pitch_shift pitch;
    control_values m = defaults(module_kind::transpose);

    void process(stereo& x, unsigned, unsigned frames) noexcept override {
      pitch.run(m, rate, {std::span(x.left).first(frames), std::span(x.right).first(frames)});
    }
  } tail;

  tail.m[param::mix] = 75;
  auto m = defaults(module_kind::room);
  m[param::size] = 88;
  m[param::decay] = 8400;
  m[param::damp] = 35;
  m[param::cut] = 100;
  m[param::mix] = 100;
  room space;
  std::vector<float> left(rate * 5), right(left.size());
  for (unsigned i = 0; i < rate; ++i) {
    left[i] = right[i] = float(.2 * std::sin(signal::tau * i * 220 / rate));
  }
  space.run(m, rate, {left, right}, &tail);
  // The pitch must be present after release. Several seconds later
  // the tail must still be falling, even at subsonic frequencies.
  std::complex<double> first{}, second{};
  double early = 0, late = 0;
  for (unsigned i = 0; i < rate; ++i) {
    const double a = left[rate + i];
    const double b = left[4 * rate + i];
    first += a * std::polar(1., signal::tau * i * 440 / rate);
    second += a * std::polar(1., signal::tau * i * 880 / rate);
    early += a * a;
    late += b * b;
  }
  CHECK((std::abs(first) + std::abs(second)) / rate > .001);
  CHECK(late < early * .001);
}

void check_freeze() {
  auto m = defaults(module_kind::room);
  m[param::mix] = m[param::motion] = m[param::damp] = 100;
  m[param::decay] = 650;
  m[param::size] = 25;
  constexpr unsigned rate = 16000;
  room a, b;
  std::array<float, 1600> strike{}, silent{};
  for (auto* space : {&a, &b}) {
    strike.fill(0);
    silent.fill(0);
    strike[0] = 1;
    space->run(m, rate, {strike, silent});
    space->freeze(true);
    CHECK(space->frozen());
  }
  const response first(a, m, rate, false);
  const response second(b, m, rate, false);
  CHECK(first.left == second.left && first.right == second.right);
  const double early = first.energy(rate / 2);
  CHECK(early > 1e-5);
  m[param::size] = 100;
  const response idle(a, m, rate, false);
  const response busy(b, m, rate, true);
  const double late = busy.energy(rate / 2);
  CHECK(late > early * .8 && late < early * 1.2);
  CHECK(idle.left == busy.left && idle.right == busy.right);
  b.freeze(false);
  const response released(b, m, rate, false);
  CHECK(released.energy(rate / 2) < late * .001);
  a.reset();
  CHECK(!a.frozen());
}

void check_resize() {
  room processor;
  for (double rate : {minimum_rate, 44100., 96000., maximum_rate}) {
    auto m = defaults(module_kind::room);
    m[param::width] = 0;
    m[param::mix] = 100;
    processor.reset();

    // traverse the longest pre-delay and feedback memories, then move
    // both taps during the tail. the wet signal must stay mono here.
    std::array<float, 1024> left{}, right{};
    double peak = 0;
    for (unsigned i = 0; i < 180; ++i) {
      m[param::time] = i < 100 || i % 3 ? 150 : 0;
      m[param::size] = i < 100 || i % 2 ? 100 : 0;
      m[param::decay] = i % 2 ? 12000 : 90;
      m[param::damp] = i % 3 ? 0 : 100;
      m[param::motion] = i % 4 ? 100 : 0;
      m[param::position] = i < 100 ? 5 : (i % 3 ? -100 : 100);
      m[param::distance] = i < 100 ? 2 : (i % 4 ? 100 : 0);
      m[param::bloom] = i < 100 ? 100 : i % 5 * 23;
      left.fill(0);
      right.fill(0);
      right.front() = 1;
      processor.run(m, rate, {left, right});
      CHECK(left == right);
      for (const auto value : left) {
        CHECK(std::isfinite(value));
        peak = std::max(peak, std::abs(double(value)));
      }
    }
    CHECK(peak > .0001 && peak < 2);
  }
}
} // namespace

void check_room() {
  check_freeze();
  check_decay();
  check_placement();
  check_bloom();
  check_resize();
  check_tail();
}
