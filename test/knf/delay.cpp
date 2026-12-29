#include "knf/dsp/effects/delay.hpp"
#include "check.hpp"

#include <complex>
#include <vector>

using namespace knf;
using namespace knf::dsp;

namespace {

struct amplifier final : feedback_path {
  double gain = 1;
  unsigned next{};

  void process(stereo& audio, unsigned offset, unsigned frames) noexcept override {
    CHECK(offset == next);
    next += frames;
    for (unsigned i = 0; i < frames; ++i) {
      audio.left[i] *= float(gain);
      audio.right[i] *= float(gain);
    }
  }
};

void impulse(double rate, double time) {
  auto m = defaults(module_kind::echo);
  m[param::time] = time;
  m[param::mix] = 100;
  m[param::feedback] = 100;
  m[param::spread] = 0;
  m[param::width] = 0;
  delay direct, shaped;
  amplifier amp;
  stereo a{}, b{}, tap{};
  a.left[0] = .7f;
  a.right[0] = -.5f;
  for (unsigned frame = 0; frame < 2.1 * rate; frame += quantum) {
    b = a;
    direct.run(m, rate, 120, {a.left, a.right});
    amp.next = 0;
    shaped.run(m, rate, 120, {b.left, b.right}, &amp);
    CHECK(amp.next == quantum);
    for (unsigned i = 0; i < quantum; ++i) {
      CHECK(std::abs(a.left[i] - b.left[i]) < 1e-6);
      CHECK(std::abs(a.right[i] - b.right[i]) < 1e-6);
    }
    a.clear(quantum);
  }

  // Even an insert with 60 dB of makeup cannot keep feeding itself.
  shaped.reset();
  amp.gain = 1000;
  b.clear(quantum);
  b.left[0] = .01f;
  double energy = 0;
  for (unsigned frame = 0; frame < 2 * rate; frame += quantum) {
    amp.next = 0;
    shaped.run(m, rate, 120, {b.left, b.right, {tap.left, tap.right}}, &amp, 2);
    for (unsigned i = 0; i < quantum; ++i) {
      energy += tap.left[i] * tap.left[i];
      CHECK(tap.right[i] == 0);
      if (frame > rate * 1.75) {
        CHECK(std::abs(tap.left[i]) < 1e-5);
      }
    }
    b.clear(quantum);
  }
  CHECK(energy > 0 && energy < .002);
}

void end_tap() {
  auto m = defaults(module_kind::echo);
  m[param::time] = 10;
  m[param::spread] = m[param::feedback] = 0;
  m[param::mix] = 100;
  m[param::tap_after] = 1;
  delay line;
  amplifier mute;
  mute.gain = 0;
  std::array<float, 2400> a{}, b{};
  a.fill(.5f);
  line.run(m, 48000, 120, {a, b}, &mute);
  CHECK(std::ranges::all_of(a, [](float v) { return v == 0; }));
  // Move upstream while the held note is in flight.
  m[param::tap_after] = 0;
  a.fill(.5f);
  mute.next = 0;
  line.run(m, 48000, 120, {a, b}, &mute);
  CHECK(a.front() > 0 && a.front() < .01f);
  CHECK(a.back() == .5f);
}

void tuned_tap(unsigned rate, double semitones) {
  auto m = defaults(module_kind::echo);
  m[param::time] = 160;
  m[param::spread] = m[param::feedback] = 0;
  m[param::mix] = 100;
  const auto& tap = catalog::echo_taps[0];
  m[tap.at] = 50;
  m[tap.level] = 100;
  m[tap.tune] = semitones;
  m[catalog::echo_taps[delay_taps::end].level] = 0;
  std::vector<float> a(rate), b(rate);
  const unsigned spacing = rate / 11;
  for (unsigned i = 0; i < 3; ++i) {
    a[i * spacing] = .8f;
  }
  for (unsigned i = rate / 3; i < rate; ++i) {
    a[i] = float(.5 * std::sin(signal::tau * 220 * i / rate));
  }
  for (unsigned i = 0; i < rate; ++i) {
    b[i] = -.5f * a[i];
  }
  delay line;
  line.run(m, rate, 120, {a, b});
  for (unsigned i = 0; i < 3; ++i) {
    const unsigned at = i * spacing + rate * 80 / 1000;
    CHECK(a[at] > .03f);
    for (unsigned j = at + rate / 1000; j < at + spacing; ++j) {
      CHECK(std::abs(a[j]) < .002);
    }
  }
  const double hz = 220 * std::exp2(semitones / 12);
  std::complex<double> note{};
  double energy = 0;
  const unsigned n = rate / 5;
  for (unsigned i = rate - n; i < rate; ++i) {
    CHECK(a[i] == -2 * b[i]);
    energy += a[i] * a[i];
    note += std::polar(double(a[i]), -signal::tau * hz * i / rate);
  }
  CHECK(energy > .1 * n);
  CHECK(2 * std::norm(note) > .999 * energy * n);
}

void check_freeze() {
  auto m = defaults(module_kind::echo);
  m[param::time] = 40.01;
  m[param::spread] = m[param::feedback] = 0;
  m[param::mix] = 100;
  delay line;
  amplifier repeats;
  repeats.gain = 0;
  constexpr unsigned rate = 48000, period = 1920;
  std::array<float, period> a{}, b{};
  a[900] = .5f;
  line.run(m, rate, 120, {a, b});
  line.freeze(true);
  CHECK(line.frozen());
  CHECK(line.loop_frames()[0] == period);
  m[param::time] = 175;
  for (int trip = 0; trip < 40; ++trip) {
    a.fill(0);
    b.fill(0);
    b[850] = 1;
    repeats.next = 0;
    line.run(m, rate, 120, {a, b}, &repeats);
    CHECK(a[900] > .1f);
    CHECK(std::abs(b[850]) < 1e-6);
  }
  line.freeze(false);
  line.reset();
  a.fill(0);
  b.fill(0);
  line.run(m, rate, 120, {a, b});
  CHECK(!line.frozen() && std::ranges::all_of(a, [](float x) { return x == 0; }));
}

double movement(bool jump) {
  // Both times are whole periods of the probe. Two stationary heads
  // must therefore agree throughout the crossfade.
  auto m = defaults(module_kind::echo);
  m[param::time] = 50;
  m[param::mix] = 100;
  m[param::spread] = m[param::feedback] = 0;
  m[param::type] = jump;
  delay fixed, changed;
  amplifier amp;
  stereo a{}, b{};
  double difference = 0;
  for (unsigned frame = 0; frame < 24000; frame += quantum) {
    for (unsigned i = 0; i < quantum; ++i) {
      a.left[i] = float(.2 * signal::sine(double((frame + i) % 96) / 96));
    }
    b = a;
    m[param::time] = 50;
    fixed.run(m, 48000, 120, {a.left, a.right});
    if (frame > 12000) {
      m[param::time] = frame > 12300 ? 80 : 150;
    }
    amp.next = 0;
    changed.run(m, 48000, 120, {b.left, b.right}, &amp);
    for (unsigned i = 0; i < quantum; ++i) {
      difference = std::max(difference, std::abs(double(a.left[i]) - b.left[i]));
    }
  }
  return difference;
}

} // namespace

void check_delay() {
  end_tap();
  tuned_tap(minimum_rate, -24);
  tuned_tap(48000, 12);
  tuned_tap(maximum_rate, 24);
  check_freeze();
  impulse(8000, .1);
  impulse(44100, 3.43);
  impulse(96000, 10);
  CHECK(movement(true) < 1e-6);
  CHECK(movement(false) > .2);
}
