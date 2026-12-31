#include "knf/dsp/effects/comb.hpp"
#include "check.hpp"
#include "knf/dsp/effects/effect.hpp"
#include "knf/dsp/signal.hpp"

#include <vector>

using namespace knf;
using namespace knf::dsp;

namespace {

std::vector<float> excite(
    const control_values& m, double key, double rate, unsigned frames, unsigned outlet = 0
) {
  comb_state comb;
  std::vector<float> result(frames);
  sample_block x{}, wet;
  std::array audio{&x}, tap{&wet};
  x[0] = .015625f;
  for (unsigned i = 0; i < frames; i += quantum) {
    const unsigned size = std::min(quantum, frames - i);
    comb.run(m, key, rate, {audio, {}, size, false, {outlet, tap}});
    const auto& output = outlet ? wet : x;
    for (unsigned j = 0; j < size; ++j) {
      result[i + j] = 64 * output[j];
    }
    x.fill(0);
  }
  return result;
}

void taps() {
  auto m = defaults(module_kind::comb);
  m[param::tune] = 375;
  m[param::ratio] = 1;
  m[param::feedback] = 0;
  m[param::tap] = -100;
  m[param::mix] = 0;
  const auto dry = excite(m, 72, 48000, 192);
  CHECK(dry[0] == 1 && dry[64] == 0);
  const auto wet = excite(m, 72, 48000, 192, 1);
  CHECK(wet[0] == .5 && wet[64] == -.5 && wet[128] == 0);

  m[param::mix] = 100;
  m[param::ratio] = 2;
  m[param::tap] = 100;
  m[param::damp] = 0;
  m[param::feedback] = -50;
  const auto split = excite(m, 72, 48000, 192);
  CHECK(split[0] == .5 && split[32] == .5);
  CHECK(std::abs(split[64] + .25) < 1e-6 && std::abs(split[96] + .25) < 1e-6);
  CHECK(std::abs(split[128] - .125) < 1e-6);
}

void response(double rate, double feedback) {
  auto m = defaults(module_kind::comb);
  m[param::tune] = 293.66477;
  m[param::ratio] = 2.65;
  m[param::mix] = 71;
  m[param::tap] = -65;
  m[param::feedback] = feedback;
  m[param::damp] = 63;

  const comb_tuning t(m, 65, rate);
  const comb_filter filter(t);
  const auto impulse = excite(m, 65, rate, unsigned(.4 * rate));
  const double pitch = rate / t.period;
  for (double hz : {71., pitch / 2, pitch, pitch * 2, 3249., .41 * rate}) {
    std::complex<double> value{};
    for (unsigned i = 0; i < impulse.size(); ++i) {
      value += double(impulse[i]) * std::polar(1., -signal::tau * hz * i / rate);
    }
    const auto expected = filter.response(hz / rate);
    CHECK(std::abs(value - expected) < 2e-5 * (1 + std::abs(expected)));
  }
}

void decay_across_keys() {
  auto m = defaults(module_kind::comb);
  m[param::tune] = 200;
  m[param::tap] = m[param::damp] = 0;
  m[param::even] = 1;

  // all five pitches divide the sample rate and complete whole cycles in 400 ms.
  for (double sign : {1., -1.}) {
    m[param::feedback] = comb_decay(200, sign, 0).feedback_for(800);
    CHECK(sign * m.feedback() > 0);
    for (double key : {36., 48., 60., 72., 84.}) {
      const auto impulse = excite(m, key, 48000, 19201);
      CHECK(std::abs(impulse.back() - std::sqrt(.001)) < 1e-6);
    }
  }

  // high-frequency losses count toward the decay measured at the first peak.
  const double feedback = comb_decay(200, -1, 35).feedback_for(800);
  CHECK(std::abs(comb_decay(200, feedback, 35).milliseconds() - 800) < 1e-6);
  CHECK(comb_decay(200, 0, 35).milliseconds() == 0);
}

void change_pitch() {
  auto m = defaults(module_kind::comb);
  comb_state comb;
  sample_block left{}, right{};
  std::array audio{&left, &right};
  m[param::feedback] = 100;
  m[param::damp] = 0;
  for (unsigned b = 0; b < 600; ++b) {
    m[param::tune] = (b / 41) % 2 ? 6000 : 24;
    m[param::ratio] = 1 + (b % 8);
    const unsigned channels = b < 10 ? 1 : 2;
    left.fill(.48f);
    right = left;
    comb.run(m, 60, 48000, {std::span(audio).first(channels), {}, quantum, false});
    for (unsigned i = 0; i < quantum; ++i) {
      CHECK(std::isfinite(left[i]) && std::abs(left[i]) < 4);
      if (channels == 2) {
        CHECK(left[i] == right[i]);
      }
    }
  }

  comb.reset();
  left.fill(0);
  right.fill(0);
  comb.run(m, 60, 48000, {audio, {}, quantum, false});
  CHECK(left == sample_block{} && left == right);
}

} // namespace

void check_comb() {
  taps();
  for (double rate : {44100., 48000., 96000.}) {
    response(rate, 83);
    response(rate, -83);
  }
  decay_across_keys();
  change_pitch();
}
