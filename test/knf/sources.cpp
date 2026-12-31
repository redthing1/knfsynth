#include "check.hpp"
#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/classic.hpp"
#include "knf/dsp/sources/field_surface.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/math/fft.hpp"
#include "knf/patch/cycle_kernel.hpp"
#include <algorithm>
#include <cmath>

using namespace knf;
using namespace knf::dsp;

namespace {
double power(const sample_block& b) {
  double p = 0;
  for (double x : b) {
    p += x * x;
  }
  return p;
}

void check_cycle_interpolation() {
  // sweep every fractional offset, including the last interval before wrap.
  constexpr double rate = signal::tau / 16;
  std::array<float, 16> samples;
  for (unsigned i = 0; i < samples.size(); ++i) {
    samples[i] = float(std::sin(rate * i));
  }

  const auto mono = cycle_windows<1>::load(samples.data());
  const auto first = cycle_windows<2>::load(samples.data(), {0, 3});
  const auto second = cycle_windows<2>::load(samples.data(), {7, 5});
  for (unsigned i = 0; i < 4096; ++i) {
    const double t = i / 4096.;
    const cycle_kernel kernel(t);
    CHECK(std::abs(kernel(mono) - std::sin(rate * (3 + t))) < 1e-6);
    for (unsigned channel = 0; channel < 2; ++channel) {
      const auto pair = kernel(first, second, channel);
      CHECK(pair[0] == kernel(first, channel));
      CHECK(pair[1] == kernel(second, channel));
    }
  }
}

void running_clocks(module_kind kind, const drawing_data& drawing) {
  auto m = defaults(kind);
  m[param::restart] = unsigned(phase_mode::free);
  m[param::unison] = 4;
  m[param::detune] = 17;
  m[param::width] = 61;
  if (kind == module_kind::osc) {
    m[param::sub] = 44;
    m[param::sub_turns] = 3;
    m[param::sub_wave] = 1.8;
  } else if (kind == module_kind::pulse) {
    m[param::drift] = 0;
  }

  source_voices voices;
  voices.prepare(kind);
  render_slice t{48000, 261.625, 0, quantum};
  source_output current{}, held{};

  voices.reset(0, phase_mode::free);
  voices.reset(1, phase_mode::free);

  // one slot runs continuously. the other first joins late, then rests
  // across a change of pitch and double width at the next attack.
  for (unsigned block = 0; block <= 23; ++block) {
    if (block == 23) {
      voices.reset(1, phase_mode::free);
      voices.reset(0, phase_mode::resume);
      t.hz = 527;
      m[param::width] = 37;
    }
    voices.render(0, {m, drawing}, t, nullptr, held);
    if (block == 5 || block == 23) {
      voices.render(1, {m, drawing}, t, nullptr, current);
      CHECK(held.stereo && current.stereo);
      if (block == 23) {
        const auto resumed = voices.launch(0, kind);
        CHECK(resumed.size() == 4);
        CHECK(std::ranges::equal(resumed, voices.launch(1, kind)));
      }
      for (unsigned i = 0; i < quantum; ++i) {
        CHECK(std::abs(held.audio[i] - current.audio[i]) < 1e-6);
        CHECK(std::abs(held.side[i] - current.side[i]) < 1e-6);
        CHECK(std::abs(held.wrap[i] - current.wrap[i]) < 1e-9);
      }
    }
    t.frame += quantum;
  }
}

void exercise(module_kind kind, const drawing_data& drawing) {
  if (is_oscillator(kind)) {
    running_clocks(kind, drawing);
  }
  source_voices voices;
  voices.prepare(kind);
  const auto m = defaults(kind);
  const module_view model{m, drawing};

  constexpr unsigned other = limits::voices - 1;
  source_output first{}, second{};
  sample_block attack;
  double total = 0;
  for (unsigned i = 0; i < 8; ++i) {
    render_slice t{48000, 261.625, i * quantum * 1000. / 48000, quantum};
    voices.render(0, model, t, nullptr, first);
    voices.render(other, model, t, nullptr, second);
    CHECK(first.audio == second.audio);
    if (!i) {
      attack = first.audio;
    }
    total += power(first.audio);
  }

  source_voices next;
  next.prepare(kind);
  next.inherit(0, voices);
  next.split(other, voices, kind);

  const render_slice t{48000, 261.625, 8 * quantum * 1000. / 48000, quantum};
  voices.render(0, model, t, nullptr, first);
  next.render(0, model, t, nullptr, second);
  CHECK(first.audio == second.audio);
  CHECK(voices.cursor(0) == next.cursor(0));
  if (is_oscillator(kind) || kind == module_kind::bank) {
    next.render(other, model, t, nullptr, second);
    CHECK(first.audio == second.audio);
  }

  next.reset(0);
  CHECK(next.cursor(0) < 0);
  next.render(0, model, {48000, 261.625, 0, quantum}, nullptr, first);
  CHECK(first.audio == attack);
  CHECK(std::isfinite(total) && total > 0);
}

void check_stepped_table() {
  std::array<wavetable::point, 2> points{};
  points[1].at = 1;
  for (unsigned i = 0; i < limits::cycle_samples; ++i) {
    const auto v = float(std::sin(signal::tau * i / limits::cycle_samples));
    points[0].samples[i] = v;
    points[1].samples[i] = -v;
  }
  const std::array rows{wavetable::row{0, points}};
  const auto drawing = make_drawing(wavetable(rows, table_mode::step));
  const auto& waves = drawing_as<wavetable>(drawing);
  CHECK(waves.matches(rows, table_mode::step));
  CHECK(!waves.matches(rows, table_mode::aligned));
  CHECK(waves.bandwidth() == 1);
  points[1].at = .9;
  CHECK(!waves.matches(rows, table_mode::step));

  const auto render = [&](unsigned block) {
    oscillator_bank oscillator;
    source_output result;
    auto m = defaults(module_kind::table);
    m[param::width] = 0;
    std::array<float, quantum * 16> samples;
    for (unsigned first = 0; first < samples.size(); first += quantum) {
      m[param::seek] = (first / (quantum * 2)) % 2 ? 100 : 0;
      for (unsigned pos = 0; pos < quantum; pos += block) {
        const unsigned n = std::min(block, quantum - pos);
        const render_slice t{
            48000, 130.812, (first + pos) * 1000. / 48000, n, pos, quantum - pos - n
        };
        oscillator.render({m, drawing}, t, nullptr, result);
        std::copy_n(result.audio.begin(), n, samples.begin() + first + pos);
      }
    }
    return samples;
  };

  // opposite frames must not introduce a discontinuity, even when the
  // host splits a transition across several calls.
  const auto whole = render(quantum);
  CHECK(whole == render(13));
  CHECK(whole == render(1));
  double peak = 0, jump = 0;
  for (unsigned i = 1; i < whole.size(); ++i) {
    peak = std::max(peak, std::abs(double(whole[i])));
    jump = std::max(jump, std::abs(double(whole[i] - whole[i - 1])));
  }
  CHECK(peak > .1 && jump < .06 * peak);
}

auto swept_pulse() {
  auto m = defaults(module_kind::pulse);
  m[param::density] = 4.72;
  m[param::bend] = 64;
  m[param::detail] = 31;
  m[param::drift] = 0;
  m[param::bite] = 80;
  return m;
}

void check_pulse_spectrum() {
  // one slow cycle supplies the complex amplitudes of the original
  // burst. the fast clock fits six of its harmonics, at the same phases.
  constexpr unsigned size = 2048, cycles = 147;
  auto m = swept_pulse();
  m[param::width] = m[param::core] = 0;
  const auto spectrum = [&](unsigned periods, bool reverse = false) {
    // a constant negative driver reverses the carrier at the same speed.
    auto driver = defaults(module_kind::osc);
    auto wire = defaults(module_kind::wire);
    wire[param::link] = unsigned(oscillator_input::mode::indexed);
    wire[param::depth] = 200. / oscillator_input::indexed_range;
    source_output constant{};
    constant.audio.fill(-1);
    source_input input{};
    const render_slice t{48000, 48000. * periods / size, 0, quantum};
    input.clear(quantum);
    wire_motion motion;
    input.add(constant, driver, wire, t, motion);

    source_voices voice;
    voice.prepare(m.kind());
    source_output out{};
    std::array<fft::bin, size> bins;
    for (unsigned i = 0; i < size; i += quantum) {
      voice.render(0, {m, {}}, t, reverse ? &input : nullptr, out);
      for (unsigned j = 0; j < quantum; ++j) {
        bins[i + j] = {out.audio[j] / size, 0};
      }
    }
    fft::forward(bins);
    return bins;
  };

  const auto slow = spectrum(1);
  const auto high = spectrum(cycles);
  const auto reverse = spectrum(cycles, true);
  CHECK(std::hypot(slow[6].real, slow[6].imag) > .04);
  for (unsigned i = 0; i <= size / 2; ++i) {
    const auto ref = i % cycles ? fft::bin{} : slow[i / cycles];
    CHECK(std::hypot(high[i].real - ref.real, high[i].imag - ref.imag) < 1e-4);
    CHECK(std::hypot(reverse[i].real - ref.real, reverse[i].imag + ref.imag) < 1e-4);
  }
}

void check_wire_motion() {
  constexpr render_slice block{48000, 440, 0, quantum};
  wire_motion::control whole, split;
  double previous = .2;
  double slope = 0;

  for (double depth : {.2, 1., 0., .25, .9, 0., 0., 0.}) {
    const auto curve = whole.move(depth, block);
    CHECK(std::abs(curve.start - previous) < 1e-12);
    CHECK(std::abs(curve.slope - slope) < 1e-12);

    for (unsigned offset = 0; offset < quantum; offset += 7) {
      const auto length = std::min(7u, quantum - offset);
      const render_slice slice{48000, 440, 0, length, offset, quantum - offset - length};
      const auto part = split.move(depth, slice);
      for (unsigned i = 0; i < length; ++i) {
        CHECK(curve(offset + i) >= 0 && curve(offset + i) <= 1);
        CHECK(std::abs(part(i + .5) - curve(offset + i + .5)) < 1e-12);
      }
    }
    previous = curve(quantum);
    slope = curve.slope + 2 * quantum * curve.bend;
  }
  CHECK(split.move(0, block).silent());
}

void check_divided_sync() {
  const auto driver = defaults(module_kind::osc);
  auto wire = defaults(module_kind::wire);
  wire[param::link] = unsigned(oscillator_input::mode::sync);
  wire[param::depth] = 100;
  wire[param::window] = 100;
  wire[param::every] = 4;

  // a divided clock must follow signed motion through zero, even if a
  // reversal or an exact wrap falls on a host buffer boundary.
  sync_clock clock;
  source_output source{};
  source.clock = &clock;
  for (unsigned block : {1u, 19u, quantum}) {
    source_input input;
    wire_motion motion;
    double phase = 0, slow = 0;
    for (unsigned start = 0; start < 4096; start += block) {
      for (unsigned i = 0; i < block; ++i) {
        const auto step = (start + i) / 53 % 2 ? -11. / 64 : 7. / 64;
        clock.phase[i] = float(phase);
        clock.step[i] = float(step);
        source.wrap[i] = advance_phase(phase, step);
      }
      input.clear(block);
      input.add(source, driver, wire, {48000, 440, 0, block}, motion);
      CHECK(input.window_count == 1);
      for (unsigned i = 0; i < block; ++i) {
        const auto step = clock.step[i] / 4;
        const auto centre = slow + .5 * step;
        const auto gain = .5 - .5 * signal::sine(centre + .25);
        CHECK(std::abs(input.windows[0].gain(i, .5, 1) - gain) < 1e-6);
        const auto at = advance_phase(slow, step);
        CHECK(input.sync[i].hard == (at ? 1 : 0));
        if (at) {
          CHECK(std::abs(input.sync[i].remaining - (1 - at)) < 1e-9);
        }
      }
    }
  }

  // changing length in the middle of an open window finishes that window.
  sync_divider count{0, 3};
  clock.step[0] = .25f;
  clock.phase[0] = .75f;
  for (unsigned turn = 1; turn <= 7; ++turn) {
    CHECK(count.advance(clock, 0, 1, 2) == (turn == 3 || turn == 5 || turn == 7));
  }
}

void check_sync_pull() {
  // one impulse per period. the lock holds on either side of the octave
  // until the drift per turn exceeds the strongest correction.
  const auto slips = [](double drift, float depth) {
    sync_impulse impulse{0, depth, 0};
    double phase = 0;
    double advance = 0;
    for (unsigned turn = 0; turn < 100; ++turn) {
      const phase_reset hit(phase, drift, impulse);
      if (turn >= 50) {
        advance += drift + hit.after - hit.before;
      }
    }
    return advance;
  };
  for (double sign : {-1., 1.}) {
    CHECK(std::abs(slips(sign * .15, 1)) < 1.e-6);
    CHECK(sign * slips(sign * .17, 1) > 1.);
    CHECK(sign * slips(sign * .15, .5f) > 3.);
  }

  sync_impulse both{};
  both.add(.25, .75, true);
  both.add(.75, .25, false);
  CHECK(both.remaining == .625);
  double phase = .25;
  const phase_reset hit(phase, 0., both);
  CHECK(std::abs(hit.after - .75 * (.25 - .75 / signal::tau)) < 1.e-7);
}

void check_sync_spectrum() {
  constexpr unsigned size = 2048;
  constexpr double rate = 48000;
  unsigned periods = 65;
  const auto frequency = [&] { return rate * periods / size; };

  auto master = defaults(module_kind::osc);
  auto wire = defaults(module_kind::wire);
  wire[param::link] = unsigned(oscillator_input::mode::sync);
  wire[param::depth] = 100;
  auto carrier = defaults(module_kind::osc);
  carrier[param::shape] = 2;
  carrier[param::ratio] = 2.37;
  carrier[param::width] = 0;

  // settle the 5 Hz dc blocker before comparing a periodic window.
  constexpr unsigned preroll = 12 * size;
  drawing_data drawing;
  const auto render = [&](unsigned frames,
                          bool reverse = false,
                          sample_block source_output::* channel = &source_output::audio) {
    oscillator_bank clock;
    source_voices voice;
    voice.prepare(carrier.kind());
    source_input fm{}, input{};
    source_output source{}, output{};
    sync_clock track;
    wire_motion motion;
    source.clock = &track;
    std::array<float, size> samples{};
    unsigned wraps = 0;
    fm.clear(quantum);
    const double pitch = frequency();
    fm.frequency.fill(float(-2 * pitch / rate));
    for (unsigned i = 0; i < preroll + size; i += frames) {
      const auto n = std::min(frames, preroll + size - i);
      const render_slice slice{rate, pitch, 0, n};
      clock.render({master, {}}, slice, reverse ? &fm : nullptr, source);
      input.clear(n);
      input.add(source, master, wire, slice, motion);
      if (reverse) {
        input.frequency.fill(float(-4 * pitch / rate));
      }
      voice.render(0, {carrier, drawing}, slice, &input, output, stroke::shared, 0, true);
      for (unsigned j = 0; j < n; ++j) {
        if (i + j >= preroll) {
          samples[i + j - preroll] = (output.*channel)[j];
          wraps += output.wrap[j] > 0;
        }
      }
    }
    const unsigned per_cycle = reverse ? 1 : unsigned(tuned_hz(carrier, 1));
    CHECK(wraps == periods * per_cycle);
    return samples;
  };

  // after settling, a locked carrier has only dc and master harmonics.
  const auto check_spectrum = [&](const auto& samples) {
    double mean = 0, power = 0;
    for (double value : samples) {
      mean += value;
      power += value * value;
    }
    const double ac = power - mean * mean / size;
    CHECK(std::abs(mean / size) < 1e-6);
    CHECK(ac > .01 * size);
    double harmonic = 0;
    for (unsigned k = periods; k < size / 2; k += periods) {
      double x = 0, y = 0;
      for (unsigned i = 0; i < size; ++i) {
        const double angle = signal::tau * k * i / size;
        x += samples[i] * std::cos(angle);
        y += samples[i] * std::sin(angle);
      }
      harmonic += 2 * (x * x + y * y) / size;
    }
    CHECK(ac - harmonic < ac * 1e-7);
  };

  carrier[param::ratio] = 2.11;
  wire[param::link] = unsigned(oscillator_input::mode::pull);
  const auto pulled = render(quantum);
  check_spectrum(pulled);
  CHECK(pulled == render(13));
  wire[param::link] = unsigned(oscillator_input::mode::sync);
  CHECK(pulled != render(quantum));

  carrier[param::ratio] = 2.37;
  const auto locked = render(quantum);
  check_spectrum(locked);
  wire[param::window] = 100;
  const auto rounded = render(quantum);
  check_spectrum(rounded);
  CHECK(rounded != locked);
  CHECK(rounded == render(17));

  // the upper sideband now crosses nyquist. it must not fold down on
  // either side of the extra sample, even with very short buffers.
  periods = 201;
  carrier[param::shape] = 0;
  carrier[param::ratio] = 4.36;
  const auto high = render(quantum);
  CHECK(high == render(7));
  check_spectrum(high);
  periods = 65;
  carrier[param::ratio] = 2.37;
  wire[param::window] = 0;
  carrier[param::shape] = 2.5;
  carrier[param::skew] = 93;
  carrier[param::phase] = 73;
  carrier[param::width] = 34;
  carrier[param::sub] = 52;
  carrier[param::sub_turns] = 3;
  carrier[param::sub_wave] = 1.5;
  carrier[param::unison] = 4;
  const auto stack = render(quantum);
  CHECK(stack == render(7));
  check_spectrum(stack);
  check_spectrum(render(13, true));
  wire[param::window] = 74;
  check_spectrum(render(11, true));
  wire[param::window] = 0;

  carrier[param::pulse_mix] = -73;
  carrier[param::duty] = 14;
  const auto blended = render(quantum);
  CHECK(blended != stack);
  CHECK(blended == render(11));
  check_spectrum(blended);

  carrier[param::charge] = 87;
  const auto tilted = render(quantum);
  CHECK(tilted != blended && tilted == render(11));
  check_spectrum(tilted);
  carrier[param::charge] = carrier[param::pulse_mix] = 0;

  // a partial pull at an exact integer ratio must leave the natural
  // wrap in place so another oscillator can follow this clock.
  wire[param::depth] = 50;
  carrier[param::ratio] = 2;
  carrier[param::width] = 0;
  carrier[param::sub] = 0;
  carrier[param::unison] = 1;
  check_spectrum(render(1));

  // at this ratio the pulse never crosses its falling edge before the
  // next reset. even a constant segment must not leave a standing voltage.
  wire[param::depth] = 100;
  carrier[param::shape] = 3;
  carrier[param::phase] = 18;
  carrier[param::skew] = 100;
  carrier[param::ratio] = .25;
  const auto pulse = render(quantum);
  double bias = 0;
  for (auto sample : pulse) {
    bias += sample;
  }
  CHECK(std::abs(bias / size) < 1e-6);

  carrier = defaults(module_kind::formant);
  carrier[param::ratio] = 2.37;
  carrier[param::centre] = 3.4;
  check_spectrum(render(17));

  // a wide carrier must lock both oscillators. isolate the pulse's core
  // here so the burst's own overtones don't enter the reset measurement.
  carrier = defaults(module_kind::pulse);
  carrier[param::pitch] = 15;
  carrier[param::bite] = 0;
  carrier[param::width] = 100;
  check_spectrum(render(13));

  carrier = swept_pulse();
  carrier[param::ratio] = 2.37;
  carrier[param::width] = 100;
  const auto dense = render(quantum);
  CHECK(dense == render(7));
  check_spectrum(dense);
  check_spectrum(render(17, true));
  wire[param::window] = 86;
  check_spectrum(render(13));
  wire[param::window] = 0;

  harmonic_frames levels{};
  levels.tones[0][0] = levels.tones[1][0] = .72;
  levels.tones[0][2] = levels.tones[1][2] = .65;
  drawing = make_drawing(levels);
  carrier = defaults(module_kind::wave);
  carrier[param::pitch] = 15;
  carrier[param::split] = 3;
  carrier[param::width] = 82;
  check_spectrum(render(quantum));
  check_spectrum(render(7, false, &source_output::detail));
  wire[param::window] = 53;
  check_spectrum(render(19, false, &source_output::detail));
  wire[param::window] = 0;

  // let the selected third harmonic read a different frame. stereo,
  // the moved band and the carrier all follow the same master.
  std::array<wavetable::point, 2> points{};
  points[1].at = 1;
  for (unsigned i = 0; i < limits::cycle_samples; ++i) {
    const double turn = signal::tau * i / limits::cycle_samples;
    points[0].samples[i] = float(.72 * std::sin(turn));
    points[1].samples[i] = float(.92 * std::sin(turn * 3));
  }
  drawing = make_drawing(wavetable(points, nullptr, {3, 3}));
  carrier = defaults(module_kind::table);
  carrier[param::clock] = 3;
  carrier[param::group_clock] = 3;
  carrier[param::group_seek] = 100;
  carrier[param::scatter] = 24;
  carrier[param::stereo] = 100;
  carrier[param::width] = 77;
  carrier[param::ratio] = 2.37;
  carrier[param::unison] = 4;
  const auto moved = render(quantum);
  CHECK(moved == render(11));
  check_spectrum(moved);
  check_spectrum(render(17, false, &source_output::detail));
  check_spectrum(render(13, false, &source_output::side));
  wire[param::window] = 100;
  check_spectrum(render(7, false, &source_output::side));
  check_spectrum(render(17, false, &source_output::detail));
  wire[param::window] = 0;

  // a frame audition borrows the phase, never the previous sound's
  // filter history. compare against a continuously played second frame.
  carrier[param::group_clock] = follow_scan;
  auto second = carrier;
  second[param::seek] = 100;
  source_voices preview, solo;
  preview.prepare(module_kind::table);
  solo.prepare(module_kind::table);
  oscillator_bank clock;
  source_input input{};
  source_output source{}, from{}, to{};
  const render_slice slice{rate, frequency(), 0, 19};
  wire_motion motion;
  for (unsigned step = 0; step < 16; ++step) {
    clock.render({master, {}}, slice, nullptr, source);
    input.clear(slice.frames);
    input.add(source, master, wire, slice, motion);
    preview.render(0, {carrier, drawing}, slice, &input, from, stroke::shared, 2);
    solo.render(0, {second, drawing}, slice, &input, to);
    CHECK(from.monitor == source_tap::preview);
    for (unsigned i = 0; i < slice.frames; ++i) {
      CHECK(from.preview[i] == to.audio[i]);
      CHECK(from.preview_side[i] == to.side[i]);
    }
  }
}

void check_partial_seek() {
  const partial_bank bank{{{0, {0}, {0}}, {.5, {1}, {0}}, {1, {.5}, {0}}}, {0}, {0}, {}};
  auto m = defaults(module_kind::bank);
  m[param::time] = 8;
  for (unsigned clock = 0; clock < 4; ++clock) {
    m[param::clock] = clock;
    partial_source voice;
    source_output out{};
    unsigned frame = 0;
    double position = .25;

    const auto move = [&](unsigned count, double target) {
      const unsigned elapsed = frame % quantum;
      const unsigned remaining = quantum - elapsed - count;
      const render_slice slice{48000, 375, frame / 48., count, elapsed, remaining};
      m[param::seek] = target * 100;
      const auto cursor = voice.render(m, bank, slice, out, 0);
      const double step = (target - position) / (count + remaining);

      for (unsigned i = 0; i < count; ++i) {
        const double t = signal::scan_position(m, (frame + i) / 384., position + i * step);
        const double gain = std::min(2 * t, 1.5 - t);
        const double phase = (frame + i) * slice.hz / slice.rate;
        CHECK(std::abs(out.audio[i] - gain * std::cos(signal::tau * phase)) < 1e-6);
      }

      position = remaining ? position + count * step : target;
      frame += count;
      CHECK(std::abs(cursor - signal::scan_position(m, frame / 384., position)) < 1e-10);
    };

    // start at the requested frame, then change direction inside a tick.
    // the next gesture also crosses a turn or wrap on the clocked scans.
    move(17, .25);
    move(13, 0);
    move(quantum - 30, 1);
    move(quantum, 0);
    move(quantum, 1);
    move(quantum, 1);
  }
}

void check_partial_stagger() {
  // both ends of this gesture are silent. only the selected half of the
  // first harmonic crosses the narrow peak, a quarter of the way through.
  const partial_bank bank{
      {{.5, {0, 0}, {0, 0}}, {.625, {1, 0}, {0, 0}}, {.75, {0, 0}, {0, 0}}}, {0, 0}, {1, 1}, {}
  };
  auto m = defaults(module_kind::bank);
  m[param::clock] = 3;
  m[param::seek] = 50;
  m[param::window] = 1;
  m[param::centre] = 2;
  m[param::radius] = 2;
  m[param::stagger] = 100;
  m[param::first_pan] = 100;

  source_output out{};
  out.monitor = source_tap::preview;
  partial_source voice;
  render_slice slice{48000, 375, 0, quantum};
  voice.render(m, bank, slice, out, 2);
  CHECK(power(out.audio) == 0);

  m[param::stagger] = -100;
  slice.age_ms = quantum * 1000. / slice.rate;
  voice.render(m, bank, slice, out, 2);
  CHECK(out.audio == out.detail);
  CHECK(out.audio == out.preview);
  CHECK(out.side == out.detail_side);
  CHECK(out.side == out.preview_side);
  for (unsigned i = 0; i < quantum; ++i) {
    const double gain = std::max(0., 1 - std::abs(4. * i / quantum - 1));
    const double phase = (quantum + i) * slice.hz / slice.rate;
    CHECK(out.side[i] == -out.audio[i]);
    CHECK(std::abs(out.audio[i] - .5 * gain * std::cos(signal::tau * phase)) < 1e-6);
  }
}

void check_partial_air() {
  const partial_bank bank{{{0, {.25, 1}, {0, 0}}}, {0, 0}, {0, 1}, {}};
  auto m = defaults(module_kind::bank);
  m[param::first_pan] = 100;
  constexpr unsigned blocks = 1536;

  auto measure = [&](double air, double width) {
    partial_source voice;
    m[param::air] = air;
    m[param::air_width] = width;
    source_output out{};
    out.monitor = source_tap::preview;
    sample_block previous{};
    double energy = 0, fundamental = 0, lag = 0;
    for (unsigned j = 0; j < blocks; ++j) {
      voice.render(m, bank, {48000, 750, j * quantum / 48., quantum}, out, 3);
      CHECK(out.preview == out.detail);
      CHECK(out.preview_side == out.side);
      for (unsigned i = 0; i < quantum; ++i) {
        // exactly one cycle of the dry fundamental per block.
        const double phase = signal::tau * i / quantum;
        const double y = out.detail[i];
        CHECK(std::abs(out.audio[i] - y - .25 * std::cos(phase)) < 2e-7);
        CHECK(out.side[i] == -y);
        energy += y * y;
        fundamental += y * std::cos(phase * 2);
        lag += previous[i] * y;
      }
      previous = out.detail;
    }
    const double scale = 2. / (blocks * quantum);
    CHECK(std::abs(energy * scale - 1) < .08);
    CHECK(std::abs(fundamental * scale - std::cos(air * signal::tau / 400)) < .09);
    return lag / energy;
  };

  // widening the band reduces coherence one block later.
  CHECK(measure(0, 480) > .999);
  CHECK(measure(100, 80) > .88);
  CHECK(measure(100, 440) < .45);
  measure(50, 320);
}

void check_partial_pan() {
  const partial_bank bank{{{0, {.25, .5, .125}, {0, 0, 0}}}, {0, 0, 0}, {0, 1, 1}, {}};
  auto m = defaults(module_kind::bank);
  source_output out{};
  out.monitor = source_tap::preview;
  partial_source voice;
  unsigned frame = 0;
  double position = 0;

  // a held note opens and folds back to mono. reversing the gesture
  // between host blocks still reaches the new width on the same tick.
  const auto move = [&](unsigned count, double target) {
    m[param::first_pan] = -100 * target;
    m[param::last_pan] = 100 * target;
    const unsigned elapsed = frame % quantum;
    const unsigned remaining = quantum - elapsed - count;
    const render_slice slice{48000, 375, frame / 48., count, elapsed, remaining};
    voice.render(m, bank, slice, out, 3);
    CHECK(out.stereo == bool(position || target));

    const double step = (target - position) / (count + remaining);
    for (unsigned i = 0; i < count; ++i) {
      const double phase = signal::tau * (frame + i) * slice.hz / slice.rate;
      const double body = .25 * std::cos(phase);
      const double a = .5 * std::cos(2 * phase), b = .125 * std::cos(3 * phase);
      const double balance = position + i * step;
      CHECK(std::abs(out.audio[i] - body - a - b) < 1e-7);
      CHECK(std::abs(out.detail[i] - a - b) < 1e-7);
      CHECK(std::abs(out.preview[i] - a) < 1e-7);
      if (out.stereo) {
        CHECK(std::abs(out.side[i] - balance * (a - b)) < 1e-7);
        CHECK(std::abs(out.preview_side[i] - balance * a) < 1e-7);
        CHECK(out.side[i] == out.detail_side[i]);
      }
    }
    position = remaining ? position + count * step : target;
    frame += count;
  };

  move(quantum, 0);
  move(17, 1);
  move(quantum - 17, 1);
  move(22, -1);
  move(quantum - 22, .5);
  move(quantum, 0);
  move(quantum, 0);
}

void check_curved_taper() {
  // measure a single partial through both corners of its fade. the
  // midpoint should keep its phase as well as half its amplitude.
  const auto check = [](double shape, double skew, unsigned partial) {
    const classic_wave wave({{shape, 0}, {skew, 0}});
    const auto coefficient = [&](double rate) {
      constexpr unsigned size = 2048;
      double x = 0, y = 0;
      for (unsigned i = 0; i < size; ++i) {
        const double p = double(i) / size;
        const double value = wave(p, rate, 0);
        x += value * std::cos(signal::tau * p * partial);
        y += value * std::sin(signal::tau * p * partial);
      }
      return std::array{x / size, y / size};
    };

    const auto [x, y] = coefficient(.39 / partial);
    const auto [u, v] = coefficient(.44 / partial);
    const auto [a, b] = coefficient(.49 / partial);
    CHECK(std::hypot(x, y) > 1e-4);
    CHECK(std::hypot(x - 2 * u, y - 2 * v) < 1e-6);
    CHECK(std::hypot(a, b) < 1e-6);
  };

  check(0, .035, 37);
  check(0, .965, 17);
  check(4, .965, 8);
}

void check_oscillator_charge() {
  // charge changes the waveform even on a straight ramp or a half-duty
  // pulse. preserve level as warp moves either corner.
  constexpr unsigned size = 4096;
  for (double w : {.1, .5, .93}) {
    for (double shape : {2., 3.}) {
      const classic_wave plain({{shape}, {w}});
      const classic_wave charged({{shape}, {w}, {}, {.5}, {1}});
      double dry = 0, wet = 0, change = 0;
      for (unsigned i = 0; i < size; ++i) {
        const double phase = double(i) / size;
        const double x = plain(phase, 1. / size, 0);
        const double y = charged(phase, 1. / size, 0);
        dry += x * x;
        wet += y * y;
        change += (y - x) * (y - x);
      }
      CHECK(std::abs(wet - dry) < .003 * dry);
      CHECK(change > .01 * dry);
    }
  }
}

void check_moving_morph() {
  constexpr ramp warp{.1875, 1. / 512};
  constexpr double step = 1. / 512;
  const classic_wave saw({{2}, warp}), pulse({{3}, warp});
  for (double slew : {-1. / 128, 1. / 128}) {
    const ramp shape{2.5 - slew * quantum / 2, slew};
    const classic_wave moving({shape, warp});

    // visit both resets and the pulse's moving edge. the phase path
    // is quadratic, so its centred difference gives the exact velocity.
    for (double centre : {.0625, .1875, .8125}) {
      for (unsigned i = 0; i < quantum; ++i) {
        const double p = centre + (double(i) - quantum / 2) * step;
        const auto sample = [&](const classic_wave& wave, double stop) {
          const auto phase = [&](double t) {
            const double turn = -.25 - .5 * (warp(i) + t * warp.step);
            return p + step * t + (shape(i) - stop + slew * t) * turn;
          };
          const double speed = .5 * (phase(1) - phase(-1));
          return wave(signal::fraction(phase(0)), speed, i);
        };
        const double a = sample(saw, 2), b = sample(pulse, 3);
        CHECK(std::abs(moving(p, step, i) - (a + (shape(i) - 2) * (b - a))) < 1e-10);
      }
    }
  }
}

void check_pulse_turn() {
  // the pulse touches zero and turns back. no reset happens, whether
  // the turn falls on a sample or between two samples.
  const classic_wave saw({{2}}), fold({{4}});
  constexpr double step = 1. / 512, slew = 4 * step;
  for (double t : {-1., -.25, 0., .25, 1.}) {
    const classic_wave moving({{3 + t * slew, slew}});
    const double tail = t < 0 ? saw(.5 - t * step, step, 0) : fold(t * step, step, 0);
    const double expected = 1 + std::abs(t) * slew * (tail - 1);
    CHECK(std::abs(moving(signal::fraction(t * step), step, 0) - expected) < 1e-10);
  }
}

void check_projected_morph() {
  std::array<phase_motion, quantum> motion{};
  for (unsigned i = 0; i < quantum; ++i) {
    motion[i].increment = .1 * std::sin(signal::tau * i / quantum);
  }

  // once projection has locked, two ramps meeting at the projected
  // interval must produce the same response there, whatever their slope.
  const auto response = [&](double position, double slew) {
    phase_projection state;
    projected_cycle bus(quantum);
    bus.prepare(state, motion, {});
    bus.prepare(state, motion, {});
    CHECK(!bus.direct(0));

    const ramp shape{position - bus.advance(0) * slew, slew};
    const classic_wave wave({shape}, 1, motion, &bus);
    std::array phase{.13};
    wave.render(phase, 1. / 512);

    source_input input;
    input.clear(quantum);
    source_output out{};
    bus.finish(state, out, quantum, input);
    CHECK(power(out.audio) > 1e-6);
    return out.audio;
  };
  for (double position : {.5, 2.5}) {
    CHECK(response(position, 0) == response(position, 1. / 128));
  }
}

void check_oscillator_spectrum(double charge) {
  // choose a pitch that visits the whole cycle before repeating. only
  // four harmonics fit below nyquist and any other bin is an alias.
  constexpr unsigned size = 2048;
  constexpr unsigned cycles = 211;
  constexpr double frequency = 48000. * cycles / size;
  auto m = defaults(module_kind::osc);
  m[param::width] = 0;
  m[param::charge] = charge;
  source_output output{};
  const drawing_data empty;

  for (double shape = 0; shape <= 4; shape += .25) {
    m[param::shape] = shape;
    for (double skew : {0., 30., 50., 100.}) {
      m[param::skew] = skew;
      oscillator_bank osc;
      double mean = 0, power = 0;
      std::array<double, 4> real{}, imag{};
      for (unsigned i = 0; i < size; ++i) {
        if (i % quantum == 0) {
          osc.render({m, empty}, {48000., frequency, 0, quantum}, nullptr, output);
        }
        const double sample = output.audio[i % quantum];
        mean += sample;
        power += sample * sample;
        for (unsigned n = 0; n < real.size(); ++n) {
          const double phase = signal::tau * (n + 1) * i * cycles / size;
          real[n] += sample * std::cos(phase);
          imag[n] += sample * std::sin(phase);
        }
      }

      double wanted = 0;
      for (unsigned n = 0; n < real.size(); ++n) {
        wanted += 2 * (real[n] * real[n] + imag[n] * imag[n]) / size;
      }
      CHECK(power > 1);
      CHECK(std::hypot(real[0], imag[0]) > .06 * size);
      CHECK(std::abs(mean / size) < 1e-5);
      CHECK(power - wanted < power * 1e-6);
    }
  }
}

void check_orbit() {
  recording file{1, 32000, {}};
  file.audio.resize(2049);
  for (unsigned i = 0; i < file.audio.size(); ++i) {
    file.audio[i] = i / 2048.f - .25f;
  }

  auto m = defaults(module_kind::take);
  m[param::clock] = catalog::orbit_read;
  m[param::orbit_span] = 16;
  m[param::root] = 57;
  m[param::track] = 50;
  m[param::pitch] = 12;
  m[param::cents] = 25;
  const double hz = 880 * std::exp2(.25 / 12);
  CHECK(std::abs(sample_hz(m, 880) - hz) < 1e-8);

  // traversing a ramp gives a sine regardless of the recording's dc offset.
  sample_orbit::scan shared;
  source_output y{};
  for (bool reverse : {false, true}) {
    m[param::start] = reverse ? 87.5 : 12.5;
    m[param::end] = reverse ? 12.5 : 87.5;
    m[param::seek] = reverse ? 75 : 25;
    sample_source voice;
    render_slice slice{48000, 880, 0, quantum};
    CHECK(voice.render(m, file, slice, shared, y) == .3125);
    for (unsigned i = 0; i < quantum; ++i) {
      const double expected = (reverse ? -.125 : .125) * std::sin(signal::tau * hz * i / 48000);
      CHECK(std::abs(y.audio[i] - expected) < 1e-6);
    }

    // Half tracking covers one octave of a two-octave slide.
    std::array<double, quantum> glide{};
    for (unsigned i = 0; i < quantum; ++i) {
      glide[i] = std::exp2(2. * i / (quantum - 1) - 1);
    }
    slice.age_ms = 1000. * quantum / slice.rate;
    slice.glide = glide;
    voice.render(m, file, slice, shared, y);
    double turns = hz * quantum / slice.rate;
    for (unsigned i = 0; i < quantum; ++i) {
      const double expected = (reverse ? -.125 : .125) * std::sin(signal::tau * turns);
      CHECK(std::abs(y.audio[i] - expected) < 1e-6);
      turns += hz * std::sqrt(glide[i]) / slice.rate;
    }
  }

  // t5(sin x) would fold onto the third harmonic at six kilohertz.
  recording polynomial{2, 32000, {}};
  for (unsigned i = 0; i <= 2048; ++i) {
    const double x = i / 1024. - 1;
    const double third = x * (4 * x * x - 3);
    const double fifth = x * (x * x * (16 * x * x - 20) + 5);
    polynomial.audio.push_back(float(.125 + .25 * x + .125 * third + .5 * fifth));
  }
  m = defaults(module_kind::take);
  m[param::clock] = catalog::orbit_read;
  m[param::orbit_span] = 100;
  const auto cut = orbit_window::from(m, polynomial.audio.size(), polynomial.rate);
  CHECK(cut.start() == 0 && cut.end() == 1);
  sample_block cycle{};
  orbit_cycle(polynomial.audio, cut, 6000, 48000, cycle);
  sample_source high;
  high.render(m, polynomial, {48000, 6000, 0, quantum}, shared, y);
  for (unsigned i = 0; i < quantum; ++i) {
    const double phase = signal::tau * i / quantum;
    CHECK(std::abs(cycle[i] - .25 * std::sin(phase) + .125 * std::sin(3 * phase)) < 1e-5);
    CHECK(y.audio[i] == cycle[8 * i % quantum]);
  }
}

void check_orbit_scan() {
  recording file{1, 48000, {}};
  for (unsigned i = 0; i <= 2048; ++i) {
    file.audio.push_back(float(std::sin(signal::tau * i / 24)));
  }
  auto m = defaults(module_kind::take);
  m[param::clock] = catalog::orbit_read;
  m[param::orbit_span] = .3;

  // advance exactly one recorded cycle per played cycle. even when a
  // difference tone reaches zero, the moving sound should stay centred.
  sample_source whole, pieces;
  sample_orbit::scan shared;
  source_output y{}, part{};
  double sum = 0, energy = 0;
  for (unsigned j = 0; j < 384; ++j) {
    m[param::seek] = 100. * (10 + 4 * j) / 2048;
    const render_slice slice{48000, 125, 1000. * j * quantum / 48000, quantum};
    whole.render(m, file, slice, shared, y);
    if (j >= 288) {
      for (float x : y.audio) {
        sum += x;
        energy += x * x;
      }
    }
    if (j < 16) {
      for (unsigned i = 0; i < quantum; i += 17) {
        auto split = slice;
        split.frames = std::min(17u, quantum - i);
        split.elapsed = i;
        split.remaining = quantum - i - split.frames;
        shared = {};
        pieces.render(m, file, split, shared, part);
        for (unsigned k = 0; k < split.frames; ++k) {
          CHECK(std::abs(y.audio[i + k] - part.audio[k]) < 1e-6);
        }
      }
    }
  }
  CHECK(std::abs(sum) < .001 * 96 * quantum && energy > .1 * 96 * quantum);
}

void check_bow_contact() {
  auto base = defaults(module_kind::bow);
  auto back = base;
  back[param::speed] = -25;
  back[param::force] = 25;

  for (double rate : {44100., 48000., 96000.}) {
    bow_source forward, reverse;
    sample_block a{}, b{};
    double held = 0, ringing = 0, late = 0;
    for (unsigned frame = 0; frame < .65 * rate; frame += quantum) {
      const double age = 1000 * frame / rate;
      render_slice t{rate, 220, age, quantum};
      t.gate_ms = 220;
      const double grab = forward.render(base, t, a);
      const double lighter = reverse.render(back, t, b);
      // reverse at half speed and half pressure. the release should also
      // be the same vibration, now travelling without help from the bow.
      CHECK(std::abs(grab - lighter) < 1e-6);
      for (unsigned i = 0; i < quantum; ++i) {
        CHECK(std::abs(a[i] + 2 * b[i]) < 1e-6);
      }
      if (age > 160 && age < 200) {
        CHECK(grab > .7 && grab < .95);
        held += power(a);
      }
      if (age > 230 && age < 270) {
        CHECK(grab == 0);
        ringing += power(a);
      }
      if (age > 600 && age < 640) {
        late += power(a);
      }
    }
    CHECK(held > rate * .001);
    CHECK(ringing > held * .4 && late < ringing * .1);
  }
}

void check_bow_clock() {
  auto m = defaults(module_kind::bow);
  bow_source whole, split;
  for (unsigned block = 0; block < 120; ++block) {
    m[param::position] = 16 + 10 * std::sin(block * .11);
    m[param::force] = 50 + 38 * std::sin(block * .21);
    m[param::damp] = (block * 9) % 100;
    // bend across one string tick per host sample in both directions.
    const double hz = 375 + 320 * std::cos(block * .13);
    const unsigned frame = block * quantum;
    render_slice t{48000, hz, frame / 48., quantum};
    t.gate_ms = 129.5;
    sample_block reference{}, part{};
    const double grip = whole.render(m, t, reference);
    for (unsigned i = 0; i < quantum; i += t.frames) {
      t.frames = std::min(quantum - i, 17u);
      t.elapsed = i;
      t.remaining = quantum - i - t.frames;
      t.age_ms = (frame + i) / 48.;
      const double partial = split.render(m, t, part);
      for (unsigned j = 0; j < t.frames; ++j) {
        CHECK(std::abs(reference[i + j] - part[j]) < 1e-5);
      }
      if (!t.remaining) {
        CHECK(std::abs(grip - partial) < 1e-5);
      }
    }
  }
}

void check_dust() {
  auto m = defaults(module_kind::dust);
  m[param::rate] = 400;
  m[param::scatter] = 87;
  dust_source whole, split;
  sample_block expected, single;
  for (unsigned j = 0; j < 60; ++j) {
    m[param::rate] = 300 + j;
    m[param::size] = .1 + j * .09;
    trigger_events events;
    const auto cursor = whole.render(m, {44100, 220, 0, quantum}, expected, &events);
    auto pending = events.read();
    double position = 0;
    for (unsigned i = 0; i < quantum; ++i) {
      trigger_events hit;
      position = split.render(m, {44100, 220, 0, 1}, single, &hit);
      if (!hit.read().empty()) {
        CHECK(!pending.empty());
        CHECK(pending.front().frame == i);
        CHECK(pending.front().strength == hit.read().front().strength);
        pending = pending.subspan(1);
      }
      CHECK(single[0] == expected[i]);
    }
    CHECK(pending.empty());
    CHECK(position == cursor);
  }

  // The same hit, integrated over one or two samples. It has no DC
  // component even when the next hit is almost a second away.
  m[param::rate] = 1;
  m[param::scatter] = 0;
  m[param::size] = .5;
  dust_source low, high;
  double sum = 0;
  for (unsigned j = 0; j < 16; ++j) {
    low.render(m, {48000, 220, 0, quantum}, expected);
    if (j == 0) {
      CHECK(power(expected) > 1);
    }
    for (const auto value : expected) {
      high.render(m, {96000, 220, 0, 2}, single);
      CHECK(std::abs(value - .5 * (single[0] + single[1])) < 1.e-6);
      sum += value;
    }
  }
  CHECK(std::abs(sum) < 1.e-5);

  // Rate changes the speed of a partly elapsed gap, without a retrigger.
  dust_source stream;
  m[param::rate] = 100;
  const auto read = [&] { return stream.render(m, {8000, 220, 0, 40}, expected); };
  CHECK(std::abs(read() - .5) < 1.e-12);
  m[param::rate] = 50;
  CHECK(std::abs(read() - .75) < 1.e-12);
  CHECK(std::abs(read() - 1) < 1.e-12);
  CHECK(std::abs(read() - 1.25) < 1.e-12);

  // With a clock, jitter belongs to one beat. Even moving the scatter
  // between every pair of impacts leaves the next straight hit on time.
  dust_sequence rhythm;
  m[param::sync] = 1;
  double at = 0;
  for (unsigned i = 0; i < 2000; ++i) {
    m[param::scatter] = (i * 47) % 101;
    m[param::seed] = 1 + (i / 11) % 23;
    const auto hit = rhythm.advance(m);
    CHECK(hit.gap >= .16);
    at += hit.gap;
    CHECK(std::abs(at - (i + 1)) < .421);
  }
  m[param::scatter] = 0;
  CHECK(std::abs(at + rhythm.advance(m).gap - 2001) < 1.e-8);

  // A tempo change in the middle of a period preserves the remaining phase.
  dust_source clocked;
  m[param::rate] = 100;
  const auto part = [&](double bpm) {
    return clocked.render(m, {8000, 220, 0, 40, 0, 0, 1., bpm}, expected);
  };
  CHECK(std::abs(part(120) - .5) < 1.e-12);
  CHECK(std::abs(part(60) - .75) < 1.e-12);
  CHECK(std::abs(part(180) - 1.5) < 1.e-12);
}

void check_noise_grains() {
  noise_source block, individual;
  auto settings = defaults(module_kind::noise);
  sample_block whole{}, single{};

  // changing color or spacing does not restart a grain already in progress.
  for (unsigned pass = 0; pass < 9; ++pass) {
    settings[param::color] = pass % 4;
    settings[param::grain] = (17 * pass) % 101;
    const unsigned frames = quantum - pass;
    block.render(settings, {48000, 440, 0, frames}, whole);
    for (unsigned i = 0; i < frames; ++i) {
      individual.render(settings, {48000, 440, 0, 1}, single);
      CHECK(whole[i] == single[0]);
    }
    CHECK(block.random.bits == individual.random.bits);
  }
}

void check_field_surface() {
  noise_field field;
  field.frames.resize(2);
  field.frames[1].at = 1;
  for (auto& frame : field.frames) {
    frame.bands.fill(.2);
  }

  // the surface should loop without a seam or a large change in power.
  constexpr unsigned length = quantum * 380;
  const field_surface texture(53, 1. / length);
  double power = 0;
  for (unsigned i = 0; i < length; ++i) {
    const double level = texture.pressure(double(i) / length, .6);
    power += level * level;
  }
  CHECK(std::abs(power / length - 1) < .2);
  CHECK(texture.pressure(0, .6) == texture.pressure(1, .6));

  auto settings = defaults(module_kind::field);
  settings[param::ridges] = 60;
  settings[param::time] = 91;
  // a hand, a loop and a free-running stroke all aim at the same
  // control boundary even when the host slices a block into four.
  for (unsigned clock = 0; clock < 4; ++clock) {
    settings[param::clock] = clock;
    field_source whole, split, flat;
    double difference = 0;
    for (unsigned at = 0; at < length; at += quantum) {
      if (clock == 3 && at == length / 2) {
        settings[param::seek] = 80;
      }
      const render_slice block{48000, 440, at / 48., quantum};
      sample_block expected{}, plain{}, actual{};
      whole.render(settings, field, block, expected);
      settings[param::ridges] = 0;
      flat.render(settings, field, block, plain);
      settings[param::ridges] = 60;

      if (clock == 3) {
        if (!settings.seek()) {
          CHECK(expected == plain);
        } else if (at == length / 2) {
          CHECK(whole.position > 0 && whole.position < .25);
        }
      }

      for (unsigned offset = 0; offset < quantum;) {
        const unsigned n = std::min(17u, quantum - offset);
        auto part = block;
        part.frames = n;
        part.elapsed = offset;
        part.remaining = quantum - offset - n;
        part.age_ms += offset / 48.;
        split.render(settings, field, part, actual);
        for (unsigned i = 0; i < n; ++i) {
          CHECK(std::abs(expected[offset + i] - actual[i]) < 1e-6);
          difference += std::abs(expected[offset + i] - plain[offset + i]);
        }
        offset += n;
      }
    }
    CHECK(difference > 1);
    CHECK(flat.random.bits == whole.random.bits);
  }
}

void check_noise_clock() {
  auto settings = defaults(module_kind::noise);
  sample_block audio{};
  const auto ten_ms = [&](double rate) {
    noise_source voice;
    unsigned frames = unsigned(rate / 100);
    while (frames) {
      const unsigned n = std::min(quantum, frames);
      voice.render(settings, {rate, 440, 0, n}, audio);
      frames -= n;
    }
    return voice;
  };

  for (double grain : {0., 56.}) {
    settings[param::grain] = grain;
    for (unsigned color = 0; color < 4; ++color) {
      settings[param::color] = color;
      const auto reference = ten_ms(48000);
      for (double rate : {8000., 44100., 96000., 384000.}) {
        const auto voice = ten_ms(rate);
        CHECK(voice.random.bits == reference.random.bits);
        CHECK(voice.held == reference.held);
        CHECK(voice.ticks / rate == reference.ticks / 48000);
        CHECK(std::isfinite(voice.last));
      }
    }
  }
}

void check_driven_edges() {
  // a 3:1 driver at index two reverses the carrier twice per driver
  // cycle. its sidebands still belong to the played harmonic series.
  constexpr unsigned size = 2048, cycles = 33;
  constexpr double rate = 48000, pitch = rate * cycles / size;
  using mode = oscillator_input::mode;
  auto carrier = defaults(module_kind::osc);
  carrier[param::phase] = 17;
  carrier[param::sub] = 0;
  carrier[param::skew] = 50;
  auto driver = defaults(module_kind::osc);
  auto wire = defaults(module_kind::wire);
  driver[param::ratio] = 3;
  driver[param::sub] = driver[param::width] = driver[param::shape] = 0;

  wavetable::point point;
  for (unsigned i = 0; i < point.samples.size(); ++i) {
    const double t = signal::tau * i / point.samples.size();
    point.samples[i] = float(
        .72 * std::sin(t) + .23 * std::sin(3 * t) + .17 * std::sin(7 * t) +
        .115 * std::sin(11 * t) + .11 * std::sin(17 * t)
    );
  }
  const auto wave = make_drawing(wavetable({&point, 1}));
  auto table = defaults(module_kind::table);
  table[param::phase] = 17;
  table[param::width] = 0;

  const auto render =
      [&](module_view model, unsigned block, unsigned turns, bool sweep = false) {
        auto settings = model.values;
        oscillator_bank source, voice;
        source_input input;
        wire_motion motion;
        source_output raw{}, out{};
        std::array<float, size> samples;
        for (unsigned start = 0; start < 2 * size;) {
          const unsigned elapsed = start % quantum;
          const unsigned n = std::min(block, quantum - elapsed);
          const render_slice t{rate, rate * turns / size, 0, n, elapsed, quantum - elapsed - n};
          source.render({driver, {}}, t, nullptr, raw);
          input.clear(n);
          input.add(raw, driver, wire, t, motion);
          if (sweep) {
            settings[param::pulse_mix] = (start / quantum) % 2 ? -100 : 100;
          }
          voice.render({settings, model.drawing}, t, &input, out);
          std::copy_n(out.audio.begin(), n, samples.begin() + start % size);
          start += n;
        }
        return samples;
      };

  const auto alias_power = [&](const auto& data, unsigned turns, double top = 0.) {
    std::array<fft::bin, size> bins;
    for (unsigned i = 0; i < size; ++i) {
      bins[i] = {data[i] / size, 0};
    }
    fft::forward(bins);

    double harmonic = 0, folded = 0, treble = 0;
    for (unsigned i = 1; i <= size * 3 / 8; ++i) {
      const auto [x, y] = bins[i];
      const double power = x * x + y * y;
      (i % turns ? folded : harmonic) += power;
      if (!(i % turns) && i > size * 3 / 16) {
        treble += power;
      }
    }
    CHECK(harmonic > .1);
    CHECK(treble >= top);
    return folded / harmonic;
  };

  for (auto link : {mode::indexed, mode::phase}) {
    wire[param::link] = unsigned(link);
    const double scale =
        100. / (link == mode::indexed ? oscillator_input::indexed_range
                                      : oscillator_input::phase_range * signal::tau);

    // preserve the table's pitched sidebands between 9 and 18 khz.
    wire[param::depth] = 2 * scale;
    const auto from_table = render({table, wave}, quantum, cycles);
    CHECK(alias_power(from_table, cycles, .005) < .003);
    CHECK(from_table == render({table, wave}, 11, cycles));

    for (unsigned shape : {2u, 3u}) {
      carrier[param::shape] = shape;
      carrier[param::width] = 0;

      wire[param::depth] = .1 * scale;
      CHECK(alias_power(render({carrier, {}}, quantum, cycles), cycles) < 2e-6);

      wire[param::depth] = 2 * scale;
      const auto samples = render({carrier, {}}, quantum, cycles);
      CHECK(alias_power(samples, cycles) < .001);

      carrier[param::width] = 100;
      const auto pair = render({carrier, {}}, quantum, cycles);
      CHECK(pair == render({carrier, {}}, 11, cycles));

      // isolate the second clock at its own pitch and starting phase.
      const oscillator_rates rates(carrier, pitch, rate);
      const auto saved = carrier;
      carrier[param::width] = 0;
      carrier[param::phase] += 13;
      carrier[param::ratio] = rates.side_rate / rates.step;
      const auto other = render({carrier, {}}, quantum, cycles);
      carrier = saved;
      for (unsigned i = 0; i < size; ++i) {
        CHECK(std::abs(pair[i] - .5 * (samples[i] + other[i])) < 2e-6);
      }
    }

    // near c8 the operator can reverse twice within a correction window.
    // retain the upper partials as well as rejecting inharmonic folds.
    constexpr unsigned upper = 173;
    carrier[param::width] = 0;
    carrier[param::duty] = 28;
    for (unsigned shape : {0u, 1u, 2u, 3u, 4u}) {
      carrier[param::shape] = shape;
      carrier[param::pulse_mix] = shape == 2 ? 85 : 0;
      const auto high = render({carrier, {}}, quantum, upper);
      CHECK(alias_power(high, upper, .035) < 1.e-5);
      CHECK(high == render({carrier, {}}, 7, upper));
    }

    carrier[param::shape] = 2;
    carrier[param::charge] = 100;
    carrier[param::pulse_mix] = 85;
    const auto charged = render({carrier, {}}, quantum, upper);
    CHECK(alias_power(charged, upper, .035) < 1.e-5);
    CHECK(charged == render({carrier, {}}, 7, upper));
    carrier[param::charge] = carrier[param::pulse_mix] = 0;

    // a rapid bipolar ramp must meet the played clock. the low-pass
    // reconstruction can round its corners without moving the ramp.
    const auto dry = render({carrier, {}}, quantum, upper);
    carrier[param::pulse_mix] = 100;
    const auto full = render({carrier, {}}, quantum, upper);
    const auto sweep = render({carrier, {}}, quantum, upper, true);
    CHECK(sweep == render({carrier, {}}, 7, upper, true));
    carrier[param::pulse_mix] = 0;

    double error = 0;
    for (unsigned i = 0; i < size; ++i) {
      const double level = 2. * (i % quantum) / quantum - 1;
      const double depth = (i / quantum) % 2 ? -level : level;
      const double residual = sweep[i] - (dry[i] + depth * (full[i] - dry[i]));
      error += residual * residual;
    }
    CHECK(error / size < .001);
  }
}

void check_double_fm() {
  auto m = defaults(module_kind::osc);
  m[param::width] = 100;
  const classic_wave wave({});
  const module_view tone{m, {}};
  const render_slice t{48000, 375, 0, quantum};
  const oscillator_rates rates(m, t.hz, t.rate);
  oscillator_state state;
  source_input input{};
  input.clear(quantum);
  source_output out{};

  // both clocks reverse together. the sub stays at the played pitch.
  constexpr float deviation = -3.f / 256;
  input.frequency.fill(deviation);
  const double rate = rates.step + deviation;
  const double other_rate = rates.side_rate + deviation;
  state.render({tone, nullptr, &wave, &input}, t, out);
  CHECK(std::abs(state.phase - signal::fraction(quantum * rate)) < 1e-12);
  CHECK(std::abs(state.side - signal::fraction(.13 + quantum * other_rate)) < 1e-12);
  CHECK(std::abs(state.sub - rates.step * .5 * quantum) < 1e-12);

  // a reset inside the last sample leaves a fraction of that same deviation.
  input.sync.back() = {.hard = 1, .pull = 0, .remaining = .25};
  input.synced = true;
  state.render({tone, nullptr, &wave, &input}, t, out);
  CHECK(std::abs(state.phase - signal::fraction(.25 * rate)) < 1e-12);
  CHECK(std::abs(state.side - (.13 + .25 * other_rate)) < 1e-12);
}

void check_harmonic_morph() {
  harmonic_frames levels{};
  levels.tones[0][0] = levels.tones[0][1] = levels.tones[1][0] = 1.;
  const auto shape = make_drawing(levels);
  auto m = defaults(module_kind::wave);
  m[param::width] = m[param::morph] = 0;
  m[param::split] = 2;
  oscillator_bank bank;
  harmonic_state wave;
  source_output out{};
  bank.render({m, shape}, {48000, 375, 0, quantum}, nullptr, out, {&wave});

  // fade the upper band to silence across an uneven host split. its
  // contribution to the normalization of the fundamental fades with it.
  m[param::morph] = 100;
  unsigned played = 0;
  for (unsigned count : {17u, quantum - 17}) {
    const render_slice slice{48000, 375, 0, count, played, quantum - played - count};
    bank.render({m, shape}, slice, nullptr, out, {&wave});
    for (unsigned i = 0; i < count; ++i, ++played) {
      const double phase = (quantum + played) * 375. / 48000.;
      const double high = 1. - double(played) / quantum;
      const double scale = .92 / std::sqrt(1. + high * high);
      const double detail = scale * high * signal::sine(2 * phase);
      CHECK(std::abs(out.detail[i] - detail) < 2.e-6);
      CHECK(std::abs(out.audio[i] - detail - scale * signal::sine(phase)) < 2.e-6);
    }
  }
}

void check_harmonic_blocks() {
  harmonic_frames levels{};
  for (unsigned i = 0; i < limits::harmonics; ++i) {
    levels.tones[0][i] = .7 / (i + 1);
    levels.tones[1][i] = i % 2 ? .1 : .2;
  }
  const auto shape = make_drawing(levels);
  auto values = defaults(module_kind::wave);
  values[param::morph] = 37;
  values[param::phase] = 10;
  values[param::width] = 24;
  values[param::split] = 8;
  const module_view model{values, shape};

  source_input input{};
  for (unsigned i = 0; i < quantum; ++i) {
    input.phase[i] = float(.02 * i);
    input.frequency[i] = i % 3 ? .014f : -.025f;
    input.ring[i] = float(1 - .025 * i);
    input.sync[i].hard = i % 11 ? 0 : .75f;
  }
  oscillator_state block, individual;
  harmonic_state combined, separate;
  combined.update(values, levels);
  separate.update(values, levels);

  source_output a{}, b{};
  constexpr unsigned length = quantum - 1;
  block.render({model, &combined, nullptr, &input}, {48000, 950, 0, length}, a);

  for (unsigned i = 0; i < length; ++i) {
    source_input single{};
    single.phase[0] = input.phase[i];
    single.frequency[0] = input.frequency[i];
    single.ring[0] = input.ring[i];
    single.sync[0] = input.sync[i];
    individual.render({model, &separate, nullptr, &single}, {48000, 950, 0, 1}, b);
    CHECK(a.audio[i] == b.audio[0]);
    CHECK(a.detail[i] == b.detail[0]);
    CHECK(a.wrap[i] == b.wrap[0]);
  }

  CHECK(power(a.detail) > 0);
  CHECK(block.phase == individual.phase);
  CHECK(block.side == individual.side);
}
} // namespace

void check_sources() {
  check_oscillator_charge();
  check_moving_morph();
  check_pulse_turn();
  check_projected_morph();
  check_oscillator_spectrum(0);
  check_oscillator_spectrum(100);
  check_partial_seek();
  check_partial_stagger();
  check_partial_air();
  check_partial_pan();
  check_curved_taper();
  check_stepped_table();
  check_wire_motion();
  check_divided_sync();
  check_sync_pull();
  check_sync_spectrum();
  check_pulse_spectrum();
  check_driven_edges();
  check_double_fm();
  check_orbit();
  check_orbit_scan();
  check_bow_contact();
  check_bow_clock();
  check_dust();
  check_noise_grains();
  check_noise_clock();
  check_field_surface();
  check_cycle_interpolation();
  check_harmonic_morph();
  check_harmonic_blocks();

  harmonic_frames h{};
  h.tones[0][0] = 1;
  h.tones[1][4] = 1;

  noise_field noise;
  noise.frames.resize(2);
  noise.frames[0].bands.fill(.4);
  noise.frames[1].at = 1;
  noise.frames[1].bands.fill(.9);

  partial_bank bank{{{0, {1, .2}, {0, -.08}}, {1, {.7, .9}, {.3, .4}}}, {0, 9}, {0, 1}, {}};
  auto data = std::make_shared<recording>();
  data->id = 1;
  data->rate = 48000;
  data->audio.resize(1024);
  data->audio[43] = .3f;
  data->audio[164] = .8f;

  std::array<wavetable::point, 2> waves{};
  waves[1].at = 1;
  for (unsigned i = 0; i < waves[0].samples.size(); ++i) {
    waves[0].samples[i] = i < waves[0].samples.size() / 2 ? .5f : -.5f;
  }
  const wavetable original(waves);
  waves[1].samples[30] = 1;
  const wavetable edited(waves, &original);
  CHECK(edited.size() == 2 && original.size() == 2);
  CHECK(
      edited.at(0).first == original.at(0).first && edited.at(1).first != original.at(1).first
  );

  exercise(module_kind::osc, {});
  exercise(module_kind::table, make_drawing(edited));
  exercise(module_kind::pulse, {});
  exercise(module_kind::formant, {});
  exercise(module_kind::noise, {});
  exercise(module_kind::wave, make_drawing(h));
  exercise(module_kind::field, make_drawing(noise));
  exercise(module_kind::bank, make_drawing(bank));
  exercise(module_kind::take, data);

  source_input modulation{};
  render_slice slice{48000, 997, 0, quantum};
  auto m = defaults(module_kind::osc);
  m[param::level] = 0;
  source_voices op;
  op.prepare(module_kind::osc);
  source_output from{}, to{};
  const drawing_data empty;
  const module_view modulator{m, empty};
  op.render(0, modulator, slice, nullptr, from);
  source_mix bus{};
  op.mix(0, modulator, slice, from, {bus});
  CHECK(power(bus.dry) == 0);

  // a stereo contribution can enter after a mono one. keep both sends
  // and the isolated high band independently audible.
  source_mix second{};
  bus.dry.fill(.125f);
  dsp::stereo sent{};
  const std::array copies{source_copy{source_port::band, 0}};
  const std::span buffers(&sent, 1);
  sent.left.fill(-.125f);
  sent.right.fill(-.125f);
  bus.tap.fill(.3f);
  second.duplicate(bus, quantum, true);
  CHECK(second.tap == bus.tap);
  auto wave = defaults(module_kind::wave);
  wave[param::level] = 100;
  source_output stereo{};
  stereo.stereo = true;
  stereo.audio.fill(.5f);
  stereo.side.fill(.125f);
  stereo.detail.fill(.25f);
  stereo.detail_side.fill(-.25f);
  source_voices stack;
  stack.prepare(module_kind::wave);
  stack.mix(0, {wave, empty}, slice, stereo, {bus, &second, nullptr, nullptr, copies, buffers});
  stereo.monitor = source_tap::detail;
  bus.listen(stereo, quantum, 1);
  second.listen(stereo, quantum, -1);
  for (unsigned i = 0; i < quantum; ++i) {
    CHECK(bus.dry[i] == .75f && second.dry[i] == .5f);
    CHECK(sent.left[i] == -.125f && sent.right[i] == .375f);
    CHECK(bus.tap[i] == 0 && second.tap[i] == .5f);
  }

  stereo.band_gain = {0, 0};
  bus.listen(stereo, quantum, 1);
  second.listen(stereo, quantum, -1);
  for (unsigned i = 0; i < quantum; ++i) {
    CHECK(bus.tap[i] == .625f && second.tap[i] == -.125f);
  }

  // both bands and the high send arrive on the chosen side. the source
  // still presents its original centre signal to audio-rate connections.
  wave[param::pan] = -100;
  stack.reset(0);
  dsp::stereo low{}, high{};
  bus.clear(quantum);
  second.clear(quantum);
  sent.clear(quantum);
  stack.mix(0, {wave, empty}, slice, stereo, {bus, &second, &low, &high, copies, buffers});
  for (unsigned i = 0; i < quantum; ++i) {
    CHECK(low.right[i] == 0 && high.right[i] == 0 && sent.right[i] == 0);
    CHECK(std::abs(low.left[i] - std::sqrt(.125)) < 1e-6);
    CHECK(high.left[i] == low.left[i] && sent.left[i] == low.left[i]);
    CHECK(stereo.audio[i] == .5f && stereo.detail[i] == .25f);
  }

  auto wire = defaults(module_kind::wire);
  std::array<sample_block, 4> shapes{};
  for (unsigned i = 0; i < shapes.size(); ++i) {
    modulation.clear(quantum);
    wire[param::link] = i;
    wire_motion motion;
    modulation.add(from, m, wire, slice, motion);
    source_voices carrier;
    carrier.prepare(module_kind::osc);
    carrier.render(0, {defaults(module_kind::osc), {}}, slice, &modulation, to);
    CHECK(power(to.audio) > 0);
    for (unsigned j = 0; j < i; ++j) {
      CHECK(to.audio != shapes[j]);
    }
    shapes[i] = to.audio;
  }
}
