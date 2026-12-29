#include "knf/dsp/effects/shifter.hpp"
#include "check.hpp"

#include <complex>

using namespace knf;
using namespace knf::dsp;

namespace {

void translate(unsigned rate, double input, double offset, bool reject = false) {
  auto m = defaults(module_kind::shifter);
  m[param::shift] = offset;
  m[param::spread] = 0;
  m[param::mix] = 100;

  shifter fx;
  stereo audio{};
  const double w = signal::tau / rate;
  std::complex<double> shifted{}, mirror{};
  for (unsigned n = 0; n < 2 * rate;) {
    const auto frames = std::min(quantum, 2 * rate - n);
    for (unsigned i = 0; i < frames; ++i) {
      audio.left[i] = float(std::sin(w * input * (n + i)));
    }
    fx.run(
        m, rate, {std::span(audio.left).first(frames), std::span(audio.right).first(frames)}
    );
    for (unsigned i = 0; i < frames; ++i) {
      CHECK(audio.right[i] == 0);
      if (n + i >= rate) {
        const double phase = w * (n + i);
        shifted += double(audio.left[i]) * std::polar(1., phase * (input + offset));
        mirror += double(audio.left[i]) * std::polar(1., phase * (input - offset));
      }
    }
    n += frames;
  }
  const double level = 2 * std::abs(shifted) / rate;
  CHECK(reject ? level < .002 : std::abs(1 - level) < .006);
  CHECK(2 * std::abs(mirror) / rate < .0002);
}

} // namespace

void check_shifter() {
  for (unsigned rate : {8000u, 44100u, 96000u}) {
    translate(rate, 23, 119);
    translate(rate, 742, -39);
    translate(rate, .5 * rate - 890, 900, true);
  }

  // An offset of zero cancels per channel. The wet tap stays independent of Mix.
  auto m = defaults(module_kind::shifter);
  m[param::shift] = m[param::spread] = 4;
  shifter fx;
  stereo audio, tap;
  audio.left.fill(.35f);
  audio.right = audio.left;
  fx.run(m, 48000, {audio.left, audio.right, {tap.left, tap.right}});
  CHECK(audio.left.front() == .35f && audio.left == tap.left);
  CHECK(audio.right != audio.left && audio.right != tap.right);
}
