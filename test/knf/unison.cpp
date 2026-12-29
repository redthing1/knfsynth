#include "check.hpp"
#include "knf/dsp/sources/classic.hpp"
#include "knf/dsp/sources/source.hpp"

#include <cmath>
#include <span>

using namespace knf;
using namespace knf::dsp;

namespace {

void paired_cycles() {
  // a free-running stack batches each stop. sync can request those same
  // phases individually, with the two pitches on opposite sides of a fade.
  const auto check = [](ramp shape, ramp skew, unsigned n, ramp mix = {}, ramp duty = {.5}) {
    const classic_wave wave({shape, skew, mix, duty}, n);
    std::array<double, quantum> first{}, second{};
    for (unsigned i = 0; i < n; ++i) {
      first[i] = signal::fraction(.17 * i);
      second[i] = signal::fraction(.13 - .24 * i);
    }

    for (double step : {0., .008, .019, .025, .034, .036, .047, .113, .5}) {
      const double side = step < .03 ? .18 : .017;
      auto main = first, pair = second;
      wave.render(std::span(main).first(n), step);
      wave.render(std::span(pair).first(n), side);
      for (unsigned i = 0; i < n; ++i) {
        const auto sample = wave(std::array{first[i], second[i]}, std::array{step, side}, i);
        CHECK(main[i] == sample[0]);
        CHECK(pair[i] == sample[1]);
      }
    }
  };

  check({0, 4. / (quantum - 1)}, {.035, .93 / (quantum - 1)}, quantum);
  check({4, -1. / 12}, {.965, -.93 / 48}, 49);
  check({.32, 0}, {.035, .93 / 32}, 33);
  check({0, 0}, {.5, 0}, 1);
  check({2}, {.5}, quantum, {-1, 2. / (quantum - 1)}, {.02, .96 / (quantum - 1)});
  check({0, 4. / (quantum - 1)}, {.72}, quantum, {.85}, {.98, -.96 / (quantum - 1)});
}

void launch_phases() {
  oscillator_bank bank;
  source_output out{};
  source_input input;
  input.clear(quantum);
  input.phase[0] = -.375f;
  input.frequency[0] = .125f;

  auto m = defaults(module_kind::osc);
  m[param::phase] = 23;
  m[param::unison] = 4;
  m[param::scatter] = 87;
  const unison_layout layout(m);
  const render_slice slice{48000, 440, 0, quantum};

  // pm offsets the first read. fm starts on the following interval.
  bank.reset(phase_mode::random, 79);
  bank.render({m, {}}, slice, &input, out);
  const auto phases = bank.launch();
  CHECK(phases.size() == layout.count);
  for (unsigned i = 0; i < layout.count; ++i) {
    const double offset = layout.placement(i + layout.first()).phase;
    const double start = signal::dice(79) + .23 + offset + input.phase[0];
    CHECK(std::abs(std::remainder(start - phases[i] / 256., 1.)) <= 1. / 512);
  }
  bank.reset(phase_mode::resume);
  CHECK(bank.launch().empty());
}

void wander_time() {
  oscillator_bank one, split;
  source_output a{}, b{};
  auto m = defaults(module_kind::osc);
  m[param::wander] = 8;
  m[param::wander_rate] = 2.5;
  one.reset(phase_mode::free, 71);
  split.reset(phase_mode::free, 71);
  const auto initial = one.wander_cursor();

  one.render({m, {}}, {48000, 440, 0, 64}, nullptr, a);
  split.render({m, {}}, {48000, 440, 0, 17, 0, 47}, nullptr, b);
  CHECK(std::equal(b.audio.begin(), b.audio.begin() + 17, a.audio.begin()));
  split.render({m, {}}, {48000, 440, 0, 47, 17, 0}, nullptr, b);
  CHECK(std::equal(b.audio.begin(), b.audio.begin() + 47, a.audio.begin() + 17));
  CHECK(split.wander_cursor() == one.wander_cursor());

  // an unrelated gate ends the interval early and the next interval starts
  // at another speed. the oscillator has still played the first 19 samples.
  split.render({m, {}}, {48000, 440, 0, 19, 0, 45}, nullptr, b);
  m[param::wander_rate] = 1.75;
  split.render({m, {}}, {48000, 440, 0, 41}, nullptr, b);
  const double distance = (83 * 2.5 + 41 * 1.75) / 48000.;
  CHECK(std::abs(split.wander_cursor() - initial - distance) < 2.e-11);
}

void coincident() {
  const render_slice slice{48000, 547, 0, quantum};
  auto m = defaults(module_kind::osc);
  m[param::detune] = 0;
  m[param::scatter] = 0;
  m[param::stereo] = 100;

  for (unsigned n = 2; n <= limits::unison; ++n) {
    // sweep a held stack through both extremes and back to even.
    oscillator_bank simple, bank;
    for (const double bias : {0., -72., -100., 58., 100., 0.}) {
      m[param::weight] = bias;
      source_output one{}, many{};
      m[param::unison] = 1;
      simple.render({m, {}}, slice, nullptr, one);
      m[param::unison] = n;
      bank.render({m, {}}, slice, nullptr, many);
      for (unsigned i = 0; i < slice.frames; ++i) {
        CHECK(std::abs(many.audio[i] - one.audio[i]) < 2e-7);
        CHECK(std::abs(many.side[i]) < 2e-7);
      }
    }
  }
}

void centre_clock(module_kind kind) {
  harmonic_frames frames{};
  frames[0][0] = frames[1][0] = 1.;
  frames[0][12] = frames[1][12] = .6;
  const auto shape = make_drawing(frames);
  const bool wave = kind == module_kind::wave;
  auto m = defaults(kind);
  source_input input;
  input.clear(quantum);
  for (unsigned i = 0; i < quantum; ++i) {
    input.phase[i] = float(i * .023);
    input.frequency[i] = float(std::sin(i * .15) * .035);
    input.sync[i] = i == 28 ? .72f : 0;
  }
  oscillator_bank stereo, mono, clock;
  harmonic_state h1, h2, h3;
  pulse_spectrum pulses;
  source_output left{}, centre{}, reference{};
  const render_slice slice{44100, 1073, 0, quantum};
  const auto play = [&](auto& bank, auto& h, auto& out) {
    bank.render(
        {m, shape}, slice, &input, out, {.harmonics = wave ? &h : nullptr, .pulses = &pulses}
    );
  };

  // the same strike gets wider, changes size and folds back to mono.
  for (const unsigned n : {1u, 6u, 6u, 3u, 9u, 2u, 2u, 1u}) {
    m[param::unison] = 1;
    play(clock, h3, reference);
    m[param::unison] = n;
    m[param::stereo] = 0;
    play(mono, h2, centre);
    m[param::stereo] = 86;
    play(stereo, h1, left);
    CHECK(!centre.stereo);
    CHECK(left.wrap == reference.wrap);
    CHECK(left.audio == centre.audio);
    if (wave) {
      CHECK(left.detail == centre.detail);
    }
    if (n > 1) {
      CHECK(left.stereo);
      CHECK(std::ranges::any_of(left.side, [](float x) { return std::abs(x) > .01f; }));
      if (wave) {
        CHECK(std::ranges::any_of(left.detail_side, [](float x) {
          return std::abs(x) > .01f;
        }));
      }
    }
  }
  play(stereo, h1, left);
  play(clock, h3, reference);
  CHECK(!left.stereo);
  CHECK(left.audio == reference.audio);
}

} // namespace

void check_unison() {
  paired_cycles();
  launch_phases();
  wander_time();
  coincident();
  for (auto kind :
       {module_kind::osc, module_kind::wave, module_kind::pulse, module_kind::formant}) {
    centre_clock(kind);
  }
}
