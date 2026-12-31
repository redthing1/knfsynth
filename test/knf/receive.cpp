#include "check.hpp"
#include "knf/dsp/sources/source.hpp"

#include <cmath>
#include <vector>

using namespace knf;
using namespace knf::dsp;

namespace {
float marker(unsigned i) {
  // Distinguish adjacent samples and both channels with exact binary fractions.
  return (int(i * 1777u % 32768) - 16384) / 32768.f;
}

void check_cut(double rate, bool reverse) {
  receive_tape tape;
  tape.prepare(rate);
  stereo audio;
  source_input input;
  input.part = &audio;
  input.tape = &tape;
  auto m = defaults(module_kind::receive);
  m[param::clock] = reverse ? 2 : 1;
  m[param::size] = 320;
  m[param::wait] = 180;
  const auto length = unsigned(std::round(rate * .32));
  const auto back = unsigned(std::round(rate * .18));
  std::vector<float> samples(length);
  CHECK(!tape.extract(samples));

  unsigned now = 0;
  const auto fill = [&] {
    for (unsigned j = 0; j < quantum; ++j) {
      audio.left[j] = marker(now + j);
      audio.right[j] = marker(now + j) * .5f;
    }
  };
  const auto write = [&] {
    tape.write(audio, quantum);
    now += quantum;
  };
  for (; now < rate * .82;) {
    fill();
    write();
  }

  // The first key comes in partway through the host block. The sender
  // continues for several complete turns while we keep the chord alive.
  constexpr unsigned delay = 23;
  const auto end = now + delay;
  const auto start = end - back - length;
  const auto expected = [&](unsigned i) {
    return marker(reverse ? start + length - 1 - i : start + i);
  };
  source_output out;
  receive_voice voice;
  input.offset = delay;
  for (; now < end + rate * 1.52;) {
    fill();
    const auto passed = now + input.offset - end;
    const render_slice slice{
        rate, signal::hz(60), passed * 1000. / rate, quantum - input.offset
    };
    const auto pos = voice.render(m, slice, &input, out);
    CHECK(pos >= 0 && pos <= 1);
    CHECK(out.stereo);
    for (unsigned i = 0; i < slice.frames && i + passed < length * .9; ++i) {
      CHECK(out.audio[i] == .75f * expected(i + passed));
      CHECK(out.side[i] == .25f * expected(i + passed));
    }
    write();
    input.offset = 0;
  }
  CHECK(!tape.extract(std::span(samples).first(length - 1)));
  CHECK(tape.extract(samples) == length);
  for (unsigned i = 0; i < length; ++i) {
    CHECK(samples[i] == .75f * expected(i));
  }

  // A second reader follows half the interval, capped at four times speed.
  receive_voice other;
  m[param::track] = 50;
  const std::array glide{1., .25, .25, 4., 4., 64.};
  render_slice slide{rate, signal::hz(60), 0, unsigned(glide.size())};
  slide.glide = glide;
  other.render(m, slide, &input, out);
  CHECK(other.position == 10);

  // Age the stored cut through silence. Releasing a key must not erase
  // the material a player can still turn into a permanent take.
  audio.clear(quantum);
  const auto idle = now;
  while (now < idle + rate * .65) {
    write();
  }
  CHECK(tape.extract(samples) == length);
  for (unsigned i = 0; i < length; ++i) {
    CHECK(samples[i] == .75f * expected(i));
  }

  // The next finger reads the last 23 still-uncommitted sender samples.
  input.offset = delay;
  m[param::clock] = 2;
  m[param::size] = 12;
  m[param::wait] = 0;
  fill();
  voice = {};
  voice.render(m, {rate, signal::hz(60), 0, quantum - delay}, &input, out);
  for (unsigned i = 0; i < delay; ++i) {
    CHECK(out.audio[i] == .75f * marker(now + delay - 1 - i));
  }
  write();
  CHECK(tape.extract(samples) == unsigned(std::round(rate * .012)));
  for (unsigned i = 0; i < delay; ++i) {
    CHECK(samples[i] == out.audio[i]);
  }
  CHECK(samples[delay] == 0.f);
  tape.reset();
  CHECK(!tape.extract(samples));
}

void check_band(double rate) {
  // Two octaves up, only the lower of these tones should remain in band.
  auto magnitude = [&](double frequency) {
    receive_tape tape;
    tape.prepare(rate);
    stereo audio;
    source_input input;
    input.part = &audio;
    input.tape = &tape;
    auto m = defaults(module_kind::receive);
    m[param::clock] = 1;
    m[param::size] = 240;
    m[param::wait] = 0;
    for (unsigned i = 0; i < rate * .3; i += quantum) {
      for (unsigned j = 0; j < quantum; ++j) {
        audio.left[j] = audio.right[j] = float(std::sin(2 * signal::pi * frequency * (i + j)));
      }
      tape.write(audio, quantum);
    }
    receive_voice voice;
    source_output out;
    voice.render(m, {rate, signal::hz(84), 0, quantum}, &input, out);
    double peak = 0;
    for (unsigned i = 16; i < quantum; ++i) {
      peak = std::max(peak, std::abs(double(out.audio[i])));
    }
    return peak;
  };
  CHECK(magnitude(.04) > .95);
  CHECK(magnitude(.21) < .001);
}
} // namespace

void check_receive() {
  for (double rate : {8000., 22050., 44100., 48000., 96000., 192000., 384000.}) {
    check_cut(rate, false);
    check_cut(rate, true);
    check_band(rate);
  }
}
