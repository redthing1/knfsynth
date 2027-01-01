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
  const auto check = [](classic_ramps controls, unsigned n = quantum) {
    const classic_wave wave(controls, n);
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

  constexpr double step = 1. / (quantum - 1);
  check({{0, 4 * step}, {.035, .93 * step}});
  check({{4, -1. / 12}, {.965, -.93 / 48}}, 49);
  check({{.32}, {.035, .93 / 32}}, 33);
  check({{0}, {.5}}, 1);
  check({{2}, {.5}, {-1, 2 * step}, {.02, .96 * step}});
  check({{0, 4 * step}, {.72}, {.85}, {.98, -.96 * step}});
  check({{2}, {.5}, {-.7}, {.13}, {0, step}});
  check({{2}, {.5}, {-.7}, {.13}, {0, step}, {}, {.2, -.3 * step}});
  check({{1, 2 * step}, {.29}, {.82}, {.75}, {1, -step}});

  // A bent note crosses the point where neighbouring edges overlap.
  for (double shape : {0., 1., 2., 2.75, 3., 4.}) {
    const classic_wave wave({{shape}, {.37}});
    std::array<double, quantum> phases, changes;
    double phase = .19;
    for (unsigned i = 0; i < quantum; ++i) {
      phases[i] = phase;
      changes[i] = (double(i) - quantum / 2) * .001;
      phase = signal::fraction(phase + (.04 + changes[i]));
    }
    auto batch = phases;
    wave.render(batch, .04, {}, {1}, changes);
    for (unsigned i = 0; i < quantum; ++i) {
      CHECK(batch[i] == wave(phases[i], .04 + changes[i], i));
    }
  }
}

void divide_amount() {
  auto m = defaults(module_kind::osc);
  m[param::shape] = 2;
  m[param::width] = 38;
  m[param::unison] = 3;
  m[param::stereo] = 73;

  source_voices voices;
  voices.prepare(m.kind(), 1);
  const auto play = [&](unsigned split) {
    source_output out{};
    sample_block audio;
    for (unsigned i = 0; i < quantum;) {
      const auto n = std::min(split, quantum - i);
      const render_slice time{48000, 231, 0, n, i, quantum - i - n};
      voices.render(0, {m, {}}, time, nullptr, out);
      std::copy_n(out.audio.begin(), n, audio.begin() + i);
      i += n;
    }
    return audio;
  };

  // a moving layer must follow the same gain as a crossfade between
  // two copies running at the end settings, including across a split.
  const auto run = [&](double from, double to, unsigned split) {
    voices.reset(0);
    m[param::sub] = from;
    play(quantum);
    m[param::sub] = to;
    return play(split);
  };
  const auto dry = run(0, 0, quantum);
  const auto wet = run(100, 100, quantum);
  const auto up = run(0, 100, quantum);
  const auto down = run(100, 0, 9);
  CHECK(up == run(0, 100, 7));
  CHECK(dry != wet);
  for (unsigned i = 0; i < quantum; ++i) {
    const double mix = double(i) / quantum;
    CHECK(std::abs(up[i] - std::lerp(dry[i], wet[i], mix)) < 1e-6);
    CHECK(std::abs(down[i] - std::lerp(wet[i], dry[i], mix)) < 1e-6);
  }
}

void divided_fundamental() {
  // seven turns put the edges between samples. even the narrow pulse must
  // stay centred, with the same bass phase and gain as the sine.
  constexpr unsigned size = 16 * quantum;
  constexpr double step = 7. / size;
  auto m = defaults(module_kind::osc);
  m[param::shape] = m[param::width] = 0;
  m[param::sub] = 100;

  for (double turns : {2, 3, 4, 8}) {
    m[param::sub_turns] = turns;
    for (double shape : {0., .4, 1., 1.7, 2.}) {
      m[param::sub_wave] = shape;
      oscillator_bank bank;
      source_output out{};
      double dc = 0, sine = 0, cosine = 0;
      for (unsigned start = 0; start < size; start += quantum) {
        const render_slice time{48000, 48000 * step * turns, 0, quantum};
        bank.render({m, {}}, time, nullptr, out);
        for (unsigned i = 0; i < quantum; ++i) {
          const double phase = (start + i) * step * signal::tau;
          dc += out.audio[i];
          sine += out.audio[i] * std::sin(phase);
          cosine += out.audio[i] * std::cos(phase);
        }
      }
      CHECK(std::abs(dc / size) < 1e-6);
      CHECK(std::abs(2 * sine / size - 1.18) < 1e-4);
      CHECK(std::abs(2 * cosine / size) < 1e-6);
    }
  }
}

void phase_motion_across_zero() {
  auto m = defaults(module_kind::osc);
  m[param::shape] = m[param::width] = 0;
  m[param::sub] = 65;
  m[param::sub_turns] = 3;
  m[param::phase] = 93.75;
  oscillator_bank bank;
  source_output out{};
  const render_slice start{48000, 375, 0, quantum};
  bank.render({m, {}}, start, nullptr, out);

  // cross zero in an eighth of a turn. the divided pitch and sync clock
  // continue on their natural paths even when a block splits the move.
  m[param::phase] = 6.25;
  for (unsigned pos = 0; pos < quantum;) {
    const unsigned n = std::min(13u, quantum - pos);
    const render_slice slice{48000, 375, 0, n, pos, quantum - pos - n};
    bank.render({m, {}}, slice, nullptr, out);
    for (unsigned i = 0; i < n; ++i) {
      const double t = double(pos + i) / quantum;
      const double p = (1 + t) * .5;
      const double main = signal::sine(p - .0625 + .125 * t);
      const double bass = signal::sine(p / 3);
      const double expected = main + (bass * 1.18 - main * .36) * .65;
      CHECK(std::abs(out.audio[i] - expected) < 1e-6);
      CHECK(out.wrap[i] == (pos + i + 1 == quantum ? 1 : 0));
    }
    pos += n;
  }
}

void pulse_phase_sync() {
  // a pulse at -80% should follow a separate pulse stop at 40%, even
  // when crossing the phase seam between fractional sync resets.
  auto stack = defaults(module_kind::osc);
  stack[param::shape] = 2;
  stack[param::width] = 0;
  stack[param::ratio] = 1.37;
  stack[param::charge] = 71;
  auto solo = stack;
  solo[param::shape] = 3;
  solo[param::skew] = 30;
  const auto plain = stack;
  stack[param::pulse_mix] = -80;
  stack[param::duty] = 100 * classic_position::at(solo).width;

  const auto master = defaults(module_kind::osc);
  auto wire = defaults(module_kind::wire);
  wire[param::link] = unsigned(oscillator_input::mode::sync);
  wire[param::depth] = 100;
  wire[param::window] = 65;

  oscillator_bank clock, mixed, dry, pulse;
  source_input input;
  source_output driver{}, sum{}, saw{}, square{};
  wire_motion motion;
  sync_clock track;
  driver.clock = &track;

  for (unsigned block = 0; block < 8; ++block) {
    stack[param::pulse_phase] = block % 2 ? -157.5 : 157.5;
    solo[param::phase] = block % 2 ? 56.25 : 43.75;

    for (unsigned pos = 0; pos < quantum;) {
      const unsigned n = std::min(13u, quantum - pos);
      const render_slice slice{48000, 48000 * 65. / 2048, 0, n, pos, quantum - pos - n};
      clock.render({master, {}}, slice, nullptr, driver);
      input.clear(n);
      input.add(driver, master, wire, slice, motion);
      mixed.render({stack, {}}, slice, &input, sum);
      dry.render({plain, {}}, slice, &input, saw);
      pulse.render({solo, {}}, slice, &input, square);
      for (unsigned i = 0; i < n; ++i) {
        CHECK(std::abs(sum.audio[i] - saw.audio[i] - .4 * square.audio[i]) < 1e-6);
        CHECK(sum.wrap[i] == saw.wrap[i]);
      }
      pos += n;
    }
  }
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
  m[param::sub_turns] = 3;
  const unison_layout layout(m);
  const render_slice slice{48000, 440, 0, quantum};

  // pm offsets the first read. fm starts on the following interval.
  bank.reset(phase_mode::random, 79);
  bank.render({m, {}}, slice, &input, out);
  const auto phases = bank.launch();
  CHECK(phases.size() == layout.count);
  const double raw = signal::dice(79);
  const auto check = [](unsigned tick, double clock) {
    CHECK(std::abs(std::remainder(clock - tick / 65536., 1.)) <= .5 / 65536);
  };
  for (unsigned i = 0; i < layout.count; ++i) {
    const double offset = layout.placement(i + layout.first()).phase;
    const double start = raw + .23 + offset + input.phase[0];
    CHECK(std::abs(std::remainder(start - phases[i].played / 256., 1.)) <= 1. / 512);
    check(phases[i].main, raw);
    check(phases[i].side, raw + .13);
    check(phases[i].sub, raw / 3);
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

void wander_across_rests() {
  auto m = defaults(module_kind::osc);
  m[param::wander] = 8;
  m[param::wander_rate] = 2.5;
  m[param::unison] = 5;
  m[param::detune] = 22;
  m[param::width] = 37;
  m[param::offset_hz] = -2.75;
  m[param::sub] = 32;

  oscillator_bank held, rested;
  held.reset(phase_mode::free, 71);
  rested.reset(phase_mode::free, 71);
  const auto initial = held.wander_cursor();
  render_slice slice{48000, 440, 0, quantum};
  source_output a{}, b{};

  // enter late, then rest half a second across several independent turns.
  while (slice.frame < 256 + 24000) {
    held.render({m, {}}, slice, nullptr, a);
    if (slice.frame == 256 - quantum) {
      rested.render({m, {}}, slice, nullptr, b);
      CHECK(std::abs(held.wander_cursor() - rested.wander_cursor()) < 1e-9);
    }
    slice.frame += quantum;
  }

  auto paused = rested;
  paused.reset(phase_mode::resume);
  held.reset(phase_mode::resume);
  rested.reset(phase_mode::free, 92);
  slice.hz = 523;
  m[param::wander_rate] = .96;
  m[param::wander] = 2.3;
  m[param::offset_hz] = 5;
  m[param::width] = 51;
  held.render({m, {}}, slice, nullptr, a);
  paused.render({m, {}}, slice, nullptr, b);
  const double played = (256 * 2.5 + quantum * .96) / slice.rate;
  CHECK(std::abs(paused.wander_cursor() - initial - played) < 1e-9);

  // edits apply on attack, even when the callback splits that attack.
  while (slice.elapsed < quantum) {
    slice.frames = std::min(17u, quantum - slice.elapsed);
    slice.remaining = quantum - slice.elapsed - slice.frames;
    rested.render({m, {}}, slice, nullptr, b);
    for (unsigned i = 0; i < slice.frames; ++i) {
      CHECK(std::abs(a.audio[slice.elapsed + i] - b.audio[i]) < 1e-6);
      CHECK(std::abs(a.side[slice.elapsed + i] - b.side[i]) < 1e-6);
    }
    slice.elapsed += slice.frames;
    slice.frame += slice.frames;
  }
  CHECK(std::ranges::equal(held.launch(), rested.launch()));
  CHECK(std::abs(held.wander_cursor() - rested.wander_cursor()) < 1e-9);
  CHECK(std::abs(held.clock().step - rested.clock().step) < 1e-12);
  CHECK(std::abs(std::remainder(held.clock().phase - rested.clock().phase, 1.)) < 1e-7);

  rested.reset(phase_mode::reset, 71);
  CHECK(rested.clock().phase == 0);
  CHECK(rested.wander_cursor() == initial);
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

void tuned_pair(module_kind kind, const drawing_data& drawing = {}) {
  auto m = defaults(kind);
  m[param::detune] = m[param::scatter] = 0;
  m[param::width] = 61;
  m[param::stereo] = 100;
  m[param::offset_hz] = 3;
  m[param::ratio] = 1.25;
  m[param::pitch] = 2;
  m[param::cents] = -13;
  m[stack_tunes[0]] = -12;
  m[stack_tunes[1]] = 24;

  // each hard-panned speaker must match a separate oscillator with the
  // interval applied before the fixed Hz offset, including its band limits.
  struct voice {
    oscillator_bank bank;
    harmonic_state harmonics;
    pulse_spectrum pulses;
    source_output out{};
  };

  voice pair, low, high;
  oscillator_audition member{.outlet = source_taps::member + 1};
  pair.out.audition = &member;
  source_input input;
  const auto play = [&](voice& v, double hz) {
    const oscillator_frame frame{
        .harmonics = kind == module_kind::wave ? &v.harmonics : nullptr,
        .pulses = kind == module_kind::pulse ? &v.pulses : nullptr,
        .table = {.read = kind == module_kind::table ? table_output::split : table_output::all}
    };
    v.bank.render({m, drawing}, {48000, hz, 0, quantum}, &input, v.out, frame);
  };

  constexpr double hz = 1150;
  for (unsigned n = 0; n < 6; ++n) {
    input.clear(quantum);
    if (n > 1) {
      input.synced = true;
      input.sync[27] = {.hard = .83f, .pull = 0, .remaining = .3125};
    }
    if (kind == module_kind::wave) {
      m[param::morph] = 20 * n;
    }
    m[param::unison] = 1;
    play(low, hz / 2);
    play(high, hz * 4);
    m[param::unison] = 2;
    play(pair, hz);
    CHECK(pair.out.monitor == source_tap::preview);
    CHECK(pair.out.preview == low.out.audio);

    for (unsigned i = 0; i < quantum; ++i) {
      const auto check = [](double mid, double side, double left, double right) {
        CHECK(std::abs(mid + side - left) < 2.e-6);
        CHECK(std::abs(mid - side - right) < 2.e-6);
      };
      check(pair.out.audio[i], pair.out.side[i], high.out.audio[i], low.out.audio[i]);
      if (kind == module_kind::wave || kind == module_kind::table) {
        check(
            pair.out.detail[i], pair.out.detail_side[i], high.out.detail[i], low.out.detail[i]
        );
      }
    }
  }
}

// split a control interval around a MIDI event. after the span closes
// the two members can resume sharing a cycle without a discontinuity.
void spread_shapes() {
  auto m = defaults(module_kind::osc);
  m[param::detune] = m[param::scatter] = 0;
  m[param::stereo] = 100;
  m[param::charge] = 35;
  m[param::pulse_mix] = 12;
  oscillator_bank stack, lower, upper;
  source_output pair{}, a{}, b{};
  oscillator_audition member{.outlet = source_taps::member + 1};
  pair.audition = &member;

  constexpr double spans[]{0., 1., .7, -1.5, -4., 0., 0.};
  for (const double span : spans) {
    for (unsigned offset : {0u, 19u}) {
      const unsigned frames = offset ? quantum - offset : 19;
      const render_slice slice{48000, 195, 0, frames, offset, quantum - frames - offset};
      m[param::unison] = 2;
      m[param::shape] = 2;
      m[param::skew] = 50;
      m[param::wave_span] = span;
      m[param::warp_span] = 22 * span;
      stack.render({m, {}}, slice, nullptr, pair);

      m[param::unison] = 1;
      m[param::shape] = std::clamp(2 - span, 0., 4.);
      m[param::skew] = std::clamp(50 - 22 * span, 0., 100.);
      lower.render({m, {}}, slice, nullptr, a);
      m[param::shape] = std::clamp(2 + span, 0., 4.);
      m[param::skew] = std::clamp(50 + 22 * span, 0., 100.);
      upper.render({m, {}}, slice, nullptr, b);
      for (unsigned i = 0; i < frames; ++i) {
        CHECK(std::abs(pair.audio[i] - pair.side[i] - a.audio[i]) < 2.e-6);
        CHECK(std::abs(pair.audio[i] + pair.side[i] - b.audio[i]) < 2.e-6);
        CHECK(std::abs(pair.preview[i] - a.audio[i]) < 2.e-6);
      }
    }
  }
}

void projected_pair(const drawing_data& drawing) {
  auto m = defaults(module_kind::wave);
  m[param::width] = m[param::detune] = m[param::scatter] = 0;
  m[param::stereo] = 100;
  m[param::split] = 10;
  m[stack_tunes[0]] = -24;

  // the 13th partial is absent on the clock, but two octaves down it
  // needs the same sideband protection as a standalone oscillator.
  oscillator_bank pair, solo;
  oscillator_audition member{.outlet = source_taps::member + 1};
  harmonic_state bank, reference;
  source_output both{}, single{};
  both.audition = &member;
  source_input input;
  input.clear(quantum);
  for (unsigned n = 0; n < 8; ++n) {
    for (unsigned i = 0; i < quantum; ++i) {
      const double t = (n * quantum + i) / 48000.;
      input.phase[i] = float(1.25 / signal::tau * std::sin(signal::tau * 1406.25 * t));
    }
    m[param::morph] = 12 * n;
    m[param::unison] = 1;
    solo.render({m, drawing}, {48000, 812.5, 0, quantum}, &input, single, {&reference});
    m[param::unison] = 2;
    pair.render({m, drawing}, {48000, 3250, 0, quantum}, &input, both, {&bank});
    CHECK(both.preview == single.audio);
    for (unsigned i = 0; i < quantum; ++i) {
      CHECK(std::abs(both.audio[i] - both.side[i] - single.audio[i]) < 2.e-6);
      CHECK(std::abs(both.detail[i] - both.detail_side[i] - single.detail[i]) < 2.e-6);
    }
  }
}

void member_bands() {
  harmonic_frames frames{};
  frames.tones[0][0] = frames.tones[1][0] = .6;
  frames.tones[0][12] = .3;
  frames.tones[1][12] = 1.;
  const auto shape = make_drawing(frames);
  tuned_pair(module_kind::wave, shape);
  projected_pair(shape);

  wavetable::point point;
  for (unsigned i = 0; i < point.samples.size(); ++i) {
    const double phase = signal::tau * i / point.samples.size();
    point.samples[i] = float(.6 * std::sin(phase) + .3 * std::sin(13 * phase));
  }
  tuned_pair(module_kind::table, make_drawing(wavetable({&point, 1}, nullptr, {10, 14})));
  for (auto kind :
       {module_kind::osc,
        module_kind::pulse,
        module_kind::formant,
        module_kind::wrap,
        module_kind::fmo}) {
    tuned_pair(kind);
  }
}

void centre_clock(module_kind kind) {
  harmonic_frames frames{};
  frames.tones[0][0] = frames.tones[1][0] = 1.;
  frames.tones[0][12] = frames.tones[1][12] = .6;
  const auto shape = make_drawing(frames);
  const bool wave = kind == module_kind::wave;
  auto m = defaults(kind);
  m[stack_tunes[0]] = -17.5;
  m[stack_tunes[1]] = 12;
  source_input input;
  input.clear(quantum);
  for (unsigned i = 0; i < quantum; ++i) {
    input.phase[i] = float(i * .023);
    input.frequency[i] = float(std::sin(i * .15) * .035);
    input.sync[i].hard = i == 28 ? .72f : 0;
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
  divide_amount();
  divided_fundamental();
  phase_motion_across_zero();
  pulse_phase_sync();
  launch_phases();
  wander_time();
  wander_across_rests();
  coincident();
  member_bands();
  spread_shapes();
  for (auto kind :
       {module_kind::osc,
        module_kind::wave,
        module_kind::pulse,
        module_kind::formant,
        module_kind::wrap,
        module_kind::fmo}) {
    centre_clock(kind);
  }
}
