#include "check.hpp"
#include "knf/dsp/sources/classic.hpp"
#include "knf/dsp/sources/source.hpp"

#include <cmath>

using namespace knf;
using namespace knf::dsp;

namespace {

void paired_cycles() {
  // audio-rate FM and sync can put the two phases on opposite sides
  // of the transition to a bandlimited cycle.
  const classic_wave wave({0, 4. / (quantum - 1)}, {.035, .93 / (quantum - 1)});
  for (double rate : {0., .008, .019, .047, .113, .5}) {
    for (double side : {.002, .017, .024, .18, .466}) {
      for (unsigned i = 0; i < quantum; ++i) {
        const double first = signal::fraction(.17 * i);
        const double second = signal::fraction(.13 - .24 * i);
        const auto pair = wave(std::array{first, second}, std::array{rate, side}, i);
        CHECK(pair[0] == wave(first, rate, i));
        CHECK(pair[1] == wave(second, side, i));
      }
    }
  }
}

void coincident() {
  const render_slice slice{48000, 547, 0, quantum};
  auto m = defaults(module_kind::osc);
  m[param::detune] = 0;
  m[param::scatter] = 0;
  m[param::stereo] = 100;

  source_output one{};
  oscillator_bank simple;
  simple.render({m, {}}, nullptr, slice, nullptr, one);
  for (unsigned n = 2; n <= limits::unison; ++n) {
    m[param::unison] = n;
    oscillator_bank bank;
    source_output many{};
    bank.render({m, {}}, nullptr, slice, nullptr, many);
    for (unsigned i = 0; i < slice.frames; ++i) {
      CHECK(std::abs(many.audio[i] - one.audio[i]) < 2e-7);
      CHECK(std::abs(many.side[i]) < 2e-7);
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
  source_output left{}, centre{}, reference{};
  const render_slice slice{44100, 1073, 0, quantum};
  const auto play = [&](auto& bank, auto& h, auto& out) {
    bank.render({m, shape}, wave ? &h : nullptr, slice, &input, out);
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
  coincident();
  for (auto kind :
       {module_kind::osc, module_kind::wave, module_kind::pulse, module_kind::formant}) {
    centre_clock(kind);
  }
}
