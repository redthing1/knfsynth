#include "knf/dsp/effects/delay.hpp"
#include "check.hpp"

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

} // namespace

void check_delay() {
  impulse(8000, .1);
  impulse(44100, 3.43);
  impulse(96000, 10);
}
