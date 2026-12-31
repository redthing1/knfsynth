#include "check.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/table.hpp"

#include <cmath>
#include <limits>
#include <memory>

namespace {

using namespace knf;
using namespace knf::dsp;

double sample(const drawing_data& drawing, double x, double y, double phase, double step = 0) {
  auto values = defaults(module_kind::table);
  values[param::seek] = 100 * x;
  values[param::row] = 100 * y;
  table_position position{};
  table_bands pitch({values, drawing}, step);
  table_scan scan(values, {48000, step * 48000, 0, 64}, pitch, {}, position);
  return scan.render(0, phase).full;
}

void legacy_cycles() {
  std::array<wavetable::point, 2> points{};
  points[1].at = 1;
  auto& a = points[0].samples;
  CHECK(a.size() == 256);
  for (unsigned i = 0; i < a.size(); ++i) {
    a[i] = float(std::sin(signal::tau * i / a.size()));
    points[1].samples[i] = -.5f * a[i];
  }

  CHECK(wavetable::from_period(a) == a);
  const auto drawing = make_drawing(wavetable(points));
  const auto& waves = drawing_as<wavetable>(drawing);
  CHECK(waves.matches(std::array{wavetable::row{0, points}}, table_mode::linear));
  for (unsigned i = 0; i < 257; ++i) {
    const double phase = i / 257.;
    const double expected = (1 - 1.5 * .3) * std::sin(signal::tau * phase);
    CHECK(std::abs(sample(drawing, .3, 0, phase) - expected) < 1e-5);
  }
}

void cycle_matching() {
  constexpr double period = 48000. / 440;
  wavetable::cycle run(unsigned(std::ceil(4 * period)));
  for (unsigned i = 0; i < run.size(); ++i) {
    const auto angle = signal::tau * i / period;
    run[i] = float(.68 * std::sin(angle + .21) + .24 * std::cos(1.5 * angle - .33));
  }

  // a 3:2 pair needs both turns. ignore any later changes in the run.
  CHECK(wavetable::cycle_error(run, period) > .5);
  const auto match = wavetable::cycle_error(run, 2 * period);
  CHECK(match < .002);
  run.push_back(std::numeric_limits<float>::quiet_NaN());
  CHECK(wavetable::cycle_error(run, 2 * period) == match);
  CHECK(!std::isfinite(wavetable::cycle_error(run, 2 * period + .5)));

  std::array<float, 8> samples{1, 0, -1, 0, -1, 0, 1, 0};
  CHECK(wavetable::cycle_error(samples, 4) == 2);
  samples.fill(.25f);
  CHECK(!std::isfinite(wavetable::cycle_error(samples, 4)));
  CHECK(!std::isfinite(wavetable::cycle_error({}, period)));
}

void fractional_cycles() {
  for (double period : {3.15, 4.5, 12.94, 48000. / 440, 173.2, 350.57}) {
    const auto top = std::floor(.445 * period);
    const auto wave = [top](double angle) {
      return .12 + .61 * std::cos(angle + .23) - .27 * std::sin(top * angle - .4);
    };

    const double first = .5 * period + .23;
    wavetable::cycle run(unsigned(std::ceil(first + 1.5 * period)));
    for (unsigned i = 0; i < run.size(); ++i) {
      run[i] = float(wave(signal::tau * i / period));
    }
    CHECK(wavetable::cycle_error(run, period) < .01);
    const auto cut = wavetable::from_window(run, first, period, 512);
    CHECK(cut.size() == 512);
    for (unsigned i = 0; i < cut.size(); ++i) {
      const auto angle = signal::tau * (first / period + double(i) / cut.size());
      CHECK(std::abs(cut[i] - wave(angle)) < 1e-4);
    }
  }

  // reject out-of-band harmonics before shrinking a wave.
  constexpr double period = 173.2;
  constexpr double first = .5 * period;
  wavetable::cycle run(unsigned(std::ceil(2 * period)));
  for (unsigned i = 0; i < run.size(); ++i) {
    const auto angle = signal::tau * (i - first) / period;
    run[i] = float(.3 * std::sin(7 * angle) + .7 * std::cos(36 * angle));
  }
  const auto small = wavetable::from_window(run, first, period, 64);
  CHECK(small.size() == 64);
  for (unsigned i = 0; i < small.size(); ++i) {
    CHECK(std::abs(small[i] - .3 * std::sin(signal::tau * 7 * i / 64)) < 1e-4);
  }

  // a mismatched seam should blend without changing the interior.
  for (unsigned i = 0; i < run.size(); ++i) {
    run[i] = float((i - first) / period - .5);
  }
  const auto ramp = wavetable::from_window(run, first, period);
  CHECK(ramp.size() == 256);
  CHECK(std::abs(ramp.front() - ramp.back()) < .06);
  CHECK(std::abs(ramp[64] + .25) < 1e-4);
  CHECK(std::abs(ramp[192] - .25) < 1e-4);

  CHECK(wavetable::from_window(run, -1, period).empty());
  CHECK(wavetable::from_window(run, first, 2).empty());
  CHECK(wavetable::from_window(run, first, period * 2).empty());
  CHECK(wavetable::from_window(run, first, period, 65).empty());
  run[unsigned(first)] = std::numeric_limits<float>::infinity();
  CHECK(wavetable::from_window(run, first, period).empty());
}

void high_partials() {
  for (unsigned n : {64u, 128u, 256u, 512u, 1024u, 2048u}) {
    CHECK(wavetable::accepts(n));
    CHECK(!wavetable::accepts(n - 1));
  }
  CHECK(!wavetable::accepts(4096));

  std::array<wavetable::point, 2> points{};
  points[1].at = 1;
  auto& a = points[0].samples;
  a.resize(2048);
  CHECK(!wavetable(points).size());

  for (unsigned i = 0; i < a.size(); ++i) {
    a[i] = float(std::sin(signal::tau * 1023 * i / a.size()));
  }
  points[1].samples = a;
  for (auto& value : points[1].samples) {
    value = -value;
  }

  const std::array rows{wavetable::row{0, points}};
  const auto drawing = make_drawing(wavetable(rows, table_mode::spectral));
  CHECK(drawing_as<wavetable>(drawing).bandwidth() == 1023);
  CHECK(std::abs(sample(drawing, .5, 0, 0, .0003)) > .999);
  for (unsigned i = 0; i < 257; ++i) {
    const double phase = (i + .4) / 257;
    const double expected = std::sin(signal::tau * 1023 * phase);
    CHECK(std::abs(sample(drawing, 0, 0, phase, .0003) - expected) < 1e-5);
    CHECK(std::abs(sample(drawing, 0, 0, phase, .0005)) < 1e-5);
  }
}

void harmonic_group() {
  const auto make = [](table_mode mode, table_group range, bool mask) {
    std::array<wavetable::point, 2> points{};
    points[1].at = 1;
    for (auto& frame : points) {
      frame.samples.resize(128);
      for (unsigned i = 0; i < frame.samples.size(); ++i) {
        for (unsigned h : {1u, 5u, 6u, 8u, 9u, 10u, 63u}) {
          if (!mask || (range.first <= h && h <= range.last)) {
            const auto angle = signal::tau * h * i / frame.samples.size() + frame.at * .31 * h;
            frame.samples[i] += float(.13 * std::sin(angle));
          }
        }
      }
    }
    const std::array rows{wavetable::row{0, points}};
    return make_drawing(wavetable(rows, mode, nullptr, mask ? table_group{} : range));
  };

  // compare with a separately generated set of pure components, including
  // cutoffs that cross a range boundary partway through a bandwidth fade.
  constexpr table_group groups[]{{6, 9}, {5, 5}, {1, 1}, {1, 63}, {63, 63}, {9, 58}};
  auto values = defaults(module_kind::table);
  values[param::seek] = 37;
  for (auto mode :
       {table_mode::step, table_mode::linear, table_mode::spectral, table_mode::aligned}) {
    const auto plain = make(mode, {}, false);
    for (auto range : groups) {
      const auto both = make(mode, range, false);
      const auto only = make(mode, range, true);
      for (double step : {.0003, .019, .037, .055, .073, .09}) {
        table_position cursor{};
        table_bands pitch({values, both}, step);
        table_scan scan(
            values, {48000, step * 48000, 0, 64}, pitch, {.read = table_output::split}, cursor
        );
        table_position solo{};
        table_scan::scratch storage;
        table_scan group_only(
            values,
            {48000, step * 48000, 0, 64},
            pitch,
            {.read = table_output::group},
            solo,
            &storage
        );

        for (unsigned i = 0; i < 64; ++i) {
          const double phase = (i + .2) / 64;
          const auto [full, selected] = scan.render(i, phase);
          CHECK(full == sample(plain, .37, 0, phase, step));
          CHECK(std::abs(selected - sample(only, .37, 0, phase, step)) < 1e-5);
          if (cursor.pass.upper < range.first) {
            CHECK(selected == 0);
          }

          const double side = phase * 1.013 - .38;
          const auto other = scan.render(i, signal::fraction(side));
          const auto pair = scan.render(i, phase, side, .74);
          CHECK(pair.full == full + .37 * (other.full - full));
          CHECK(pair.selected == selected + .37 * (other.selected - selected));
          CHECK(group_only.render(i, phase, side, .74).selected == pair.selected);
        }
      }
    }
  }
}

void sweep_pitch(table_bands& bands, double step) {
  // cross both ends of the selected range in both phase directions.
  static const auto motion = [] {
    std::array<phase_motion, quantum> path{};
    for (unsigned i = 0; i < quantum; ++i) {
      path[i].shift = .16 * std::sin(.47 * i);
    }
    return path;
  }();
  bands.track(table_motion{motion}, step * .99, step);
}

void held_surface(const drawing_data& drawing, bool moving, double pull, double interval = 2) {
  auto m = defaults(module_kind::table);
  m[param::seek] = 35.7;
  m[param::row] = 47.2;
  m[param::warp] = 40;
  m[param::pull] = pull;
  m[param::comb_step] = interval;
  m[param::pull_point] = 97;
  m[param::width] = 70;

  // the short periods fit in scratch, even with the extra group bands.
  // the phases and warp still move independently of the fixed surface.
  for (auto read : {table_output::all, table_output::split, table_output::group}) {
    m[param::odd] = read == table_output::all ? 0 : -57;
    for (double step : {.0001, .006, .019, .09}) {
      const render_slice slice{48000, 48000 * step, 0, quantum};
      const member_shift shift{.read = read};
      table_position a{m.seek() * .01, m.row() * .01}, b = a;
      a.warp.amount = b.warp.amount = .1;
      table_scan::scratch storage;
      table_bands pitch({m, drawing}, step);
      if (moving) {
        sweep_pitch(pitch, step);
      }
      auto held_start = a;
      table_scan remainder(m, slice, pitch, {.read = table_output::remainder}, held_start);
      table_scan direct(m, slice, pitch, shift, a);
      table_scan held(m, slice, pitch, shift, b, &storage);

      // a newly detached scan starts at its own position and may still
      // have a different warp ramp from the held scan.
      table_position moved{.86, .17};
      moved.warp.amount = step < .01 ? .1 : -.2;
      table_scan group(m, slice, pitch, {.read = table_output::group}, moved);

      // both returning heads start with the target warp and a fixed odd/even
      // balance, even while the outgoing heads follow different ramps.
      auto start_m = m;
      start_m[param::seek] = 62;
      table_position first{}, next{};
      table_scan::scratch prepared;
      table_scan home(start_m, slice, pitch, shift, first, &prepared);
      table_position independent{};
      table_scan live(start_m, slice, pitch, shift, independent);
      table_scan other(m, slice, pitch, {.read = table_output::group}, next);

      for (unsigned i = 0; i < quantum; ++i) {
        const double phase = signal::fraction(.073 * i);
        const double side = .31 - .119 * i;
        const auto [full, selected] = direct.render(i, phase, side, .7);
        const auto sample = held.render(i, phase, side, .7);
        CHECK(sample.full == full);
        CHECK(sample.selected == selected);
        if (read == table_output::split) {
          const auto rest = remainder.render(i, phase, side, .7);
          CHECK(std::abs(rest.full + selected - full) < 1e-10);
          const auto both = held.together({&group, &home, &other}, i, phase, side, .7);
          CHECK(both.main.full == full);
          CHECK(both.main.selected == selected);
          CHECK(both.moved == group.render(i, phase, side, .7).selected);
          const auto reference = live.render(i, phase, side, .7);
          CHECK(both.home.full == reference.full);
          CHECK(both.home.selected == reference.selected);
          CHECK(both.group_home == other.render(i, phase, side, .7).selected);
        }
      }
    }
  }
}

void compare_scan(
    table_scan& reference,
    table_scan& shared,
    table_scan::scratch& storage,
    unsigned count,
    unsigned note
) {
  const auto compare = [&](unsigned i, double phase) {
    const auto single = reference.render(i, phase, .37 - phase, .7);
    const auto chord = shared.render(i, phase, .37 - phase, .7);
    CHECK(chord.full == single.full);
    CHECK(chord.selected == single.selected);
  };
  for (unsigned i = 0; i < count; ++i) {
    compare(i, signal::fraction(.071 * i + .13 * note));
  }

  // several resets in one sweep must each use their own coordinates,
  // including the moving balance and any shared periods.
  for (unsigned i : {0u, count / 2, count - 1}) {
    shared.hold(storage, i, sync_jump::probe_reads, true);
    for (double phase : {.03, .41, .87}) {
      compare(i, phase);
    }
  }
}

void shared_scan(const drawing_data& drawing) {
  auto m = defaults(module_kind::table);
  m[param::unison] = 7;
  m[param::seek] = 77;
  m[param::row] = 44;
  m[param::warp] = 35;
  m[param::width] = 70;
  auto workspace = std::make_unique_for_overwrite<table_workspace>();

  // a stack shares xy motion but each member has its own pitch, bend
  // and phase. the last member takes a different path under the same mask.
  for (unsigned block = 0; block < 3; ++block) {
    m[param::odd] = block == 1 ? 0 : -38;
    m[param::pull] = block ? -92 : 0;
    for (unsigned note = 0; note < 7; ++note) {
      for (auto read : {table_output::split, table_output::group}) {
        const unsigned count = block == 2 ? 23 : quantum;
        const double step = .002 + note * .001;
        const render_slice slice{48000, step * 48000, 0, count};
        const double start = read == table_output::split ? .11 : .91;
        const double odd = block == 1 ? 0 : note == 6 && block == 2 ? -.21 : .17;
        table_position a{start + .01 * block, .26, 0, {odd}}, b = a;
        a.warp = b.warp = {-.1 + .03 * note, 1 + .25 * note, .13 * block};
        table_scan::scratch storage;
        const member_shift shift{.lane = note / 3. - 1, .read = read, .slot = note};
        table_bands pitch({m, drawing}, step);
        if (block == 2) {
          sweep_pitch(pitch, step);
        }
        table_scan reference(m, slice, pitch, shift, a);
        table_scan shared(m, slice, pitch, shift, b, &storage, workspace.get());
        compare_scan(reference, shared, storage, count, note);
      }
    }
    if (block == 1) {
      CHECK(workspace->primary.front().ready());
      CHECK(workspace->group.front().ready());
    }
  }
}

void projected_rows(
    const drawing_data& drawing, control_values m, double step, bool fixed = false
) {
  const auto warp = m.warp();
  const render_slice slice{48000, step * 48000, 0, 9, 0, 12};
  table_workspace workspace(table_workspace::width_for(drawing_as<wavetable>(drawing)));
  workspace.keys_left = 12;

  for (bool split : {false, true}) {
    m[param::warp] = fixed || split ? warp : 0;
    table_bands pitch({m, drawing}, step);
    CHECK(!fixed || pitch.nominal.blend);
    if (split && !fixed) {
      sweep_pitch(pitch, step);
    }
    const member_shift shift{.read = split ? table_output::remainder : table_output::all};
    const member_shift other{.lane = .4, .read = table_output::group};
    table_position a, b;
    if (!fixed) {
      a = {.1, .26};
      b = {.89, .73};
    }
    auto x = a, y = b;
    table_scan main(m, slice, pitch, shift, a);
    table_scan moved(m, slice, pitch, other, b);

    workspace.clear();
    table_scan::scratch first, second;
    table_scan shared(m, slice, pitch, shift, x, &first, &workspace);
    table_scan group(m, slice, pitch, other, y, &second, split ? &workspace : nullptr);
    main.nominal();
    moved.nominal();
    shared.nominal();
    group.nominal();
    shared.project_rows(workspace, slice.frames);
    if (split) {
      group.project_rows(workspace, slice.frames);
    }

    // the projected clock can cross the last shared row, then return
    // to an earlier frame as modulation subsides. each probe keeps its own xy.
    for (unsigned frame : {8u, 9u, 13u, 7u}) {
      shared.hold(first, frame, sync_jump::probe_reads, true);
      group.hold(second, frame, sync_jump::probe_reads, true);
      auto* companion = split ? &group : nullptr;
      CHECK(shared.can_stream({companion}));
      const auto stream = shared.plan(companion);
      auto* live = split ? &moved : nullptr;
      CHECK(main.can_stream({live}));
      CHECK(shared.can_stream({live}));

      constexpr std::array phases{.03, .67, .998, .14};
      std::array<table_warp::projection, phases.size()> projected;
      std::array<table_scan::outputs, phases.size()> batch{};
      for (unsigned i = 0; i < phases.size(); ++i) {
        projected[i] = stream.project<2>(frame, phases[i], .51);
      }
      stream.render<2, phases.size()>(
          projected,
          .7,
          [&](unsigned i, table_scan::outputs result) { batch[i] = result; },
          [&](unsigned) { return frame; }
      );

      for (unsigned i = 0; i < phases.size(); ++i) {
        const auto phase = phases[i];
        const auto result = batch[i];
        const auto original = main.render(frame, phase, .51, .7);
        const double detail = split ? moved.render(frame, phase, .51, .7).selected : 0;
        CHECK(result.full == original.full + detail);
        CHECK(result.selected == detail);
        const auto single = stream.sample(frame, phase, .51, .7);
        CHECK(single.full == result.full);
        CHECK(single.selected == result.selected);

        // either scan can have a prepared row while the other follows a new note.
        for (auto* head : {&main, &shared}) {
          const auto direct = head->plan(live).sample(frame, phase, .51, .7);
          CHECK(direct.full == result.full);
          CHECK(direct.selected == result.selected);
        }
        if (shared.plain(frame)) {
          CHECK(shared.fixed(phase) == main.render(frame, phase).full);
        }
      }
    }
  }
}

void projected_chord(const drawing_data& drawing, control_values m) {
  m[param::warp] = 0;
  table_workspace workspace;
  workspace.keys_left = 12;

  const auto play = [&](double step) {
    const render_slice slice{48000, step * 48000, 0, 23};
    table_bands pitch({m, drawing}, step);
    if (pitch.nominal.blend) {
      sweep_pitch(pitch, step);
    }
    table_position a{.1, .26}, b = a;
    table_scan::scratch storage;
    table_scan direct(m, slice, pitch, {}, a);
    table_scan shared(m, slice, pitch, {}, b, &storage, &workspace);
    direct.nominal();
    shared.nominal();
    CHECK(shared.can_stream({}));
    shared.project_rows(workspace, slice.frames);
    CHECK(workspace.full.front().ready());

    for (unsigned frame : {0u, 11u, 22u, 25u, 8u}) {
      shared.hold(storage, frame, sync_jump::probe_reads, true);
      const auto expected = direct.render(frame, .997, .47, .7);
      const auto result = shared.plan(nullptr).sample(frame, .997, .47, .7);
      CHECK(result.full == expected.full);
    }
  };

  // a short stack can keep the whole strip as the direct row and the
  // overlapping pairs alternate. repartitioning must retire the old rows.
  for (unsigned count : {5u, unsigned(table_workspace::slots), 5u}) {
    workspace.set_members(count);
    CHECK(!workspace.full.front().ready());
    play(.0175);
    const auto first = workspace.full.front().first;
    for (double step : {.013, .009, .001, .007, .009, .001}) {
      play(step);
    }
    if (count == 5) {
      CHECK(workspace.full.front().first == first);
    }
  }
}

void split_gain(const drawing_data& drawing, control_values m) {
  m[param::group_clock] = 0;
  m[param::group_seek] = 21;
  const render_slice time{48000, 66, 0, quantum};
  const auto play = [&](const source_input* input) {
    table_heads heads;
    oscillator_bank bank;
    source_output out{};
    table_reader(time, input).render(heads, bank, {m, drawing}, out, true);
    return out;
  };

  // a modulated clock keeps the same sample gain on both outlets.
  source_input input;
  input.clear(quantum);
  for (unsigned i = 0; i < quantum; ++i) {
    input.ring[i] = i % 3 == 0 ? 0.f : i % 3 == 1 ? -.5f : .25f;
  }
  const auto dry = play(nullptr);
  const auto wet = play(&input);
  for (unsigned i = 0; i < quantum; ++i) {
    CHECK(wet.audio[i] == dry.audio[i] * input.ring[i]);
    CHECK(wet.detail[i] == dry.detail[i] * input.ring[i]);
  }
}

void held_outlet(const drawing_data& drawing, control_values m, bool driven) {
  m[param::unison] = 5;
  m[param::group_clock] = 3;
  m[param::group_seek] = 21;
  if (!driven) {
    // only the high member runs out of room for the wide bend.
    m[stack_tunes[1]] = 24;
  }

  // switch the listener mid-note. the first sample must match a band
  // that was routed separately all along, even in a short host call.
  table_workspace workspace(table_workspace::width_for(drawing_as<wavetable>(drawing)));
  source_voices live, routed;
  live.prepare(module_kind::table, 1, &workspace);
  routed.prepare(module_kind::table, 1);
  unsigned at = 0;
  const auto play = [&](unsigned frames, unsigned outlet = 0) {
    const render_slice time{48000, 176, at / 48., frames};
    source_input drive;
    drive.clear(frames);
    for (unsigned i = 0; i < frames; ++i) {
      drive.phase[i] = float(.3 * std::sin(.031 * (at + i)));
    }
    const auto* input = driven ? &drive : nullptr;
    source_output a{}, b{};
    live.render(0, {m, drawing}, time, input, a, stroke::shared, outlet);
    routed.render(0, {m, drawing}, time, input, b, stroke::shared, outlet, true);
    for (unsigned i = 0; i < frames; ++i) {
      CHECK(a.audio[i] == b.audio[i]);
      CHECK(a.side[i] == b.side[i]);
      if (outlet) {
        CHECK(a.detail[i] == b.detail[i]);
        CHECK(a.detail_side[i] == b.detail_side[i]);
      }
    }
    at += frames;
  };

  for (unsigned block = 0; block < 12; ++block) {
    if (!driven) {
      // the same stack changes shape and delay while the outlet is closed.
      m[param::warp_bends] = block % 3 ? 7.25 : 1;
      m[param::comb_step] = 2. + .03 * block;
    }
    play(quantum);
  }
  play(7, source_taps::band);
  play(29, source_taps::rest);
  play(43);
  play(1, source_taps::rest);
  play(17, source_taps::band);
}

void stacked_scan(double interval, bool shares_crossfade) {
  std::array<wavetable::point, 4> points{};
  for (unsigned i = 0; i < points.size(); ++i) {
    auto& point = points[i];
    point.at = i % 2;
    point.samples.resize(128);
    for (unsigned j = 0; j < point.samples.size(); ++j) {
      point.samples[j] = float(signal::dice(128 * i + j + 1) - .5);
    }
  }
  const auto grid = std::span(points);
  const std::array rows{wavetable::row{0, grid.first(2)}, wavetable::row{1, grid.last(2)}};
  const auto drawing = make_drawing(wavetable(rows, table_mode::spectral, nullptr, {3, 9}));
  const auto budget = table_workspace::width_for(drawing_as<wavetable>(drawing));
  auto workspace = std::make_unique<table_workspace>(budget);

  auto m = defaults(module_kind::table);
  m[param::seek] = 77;
  m[param::row] = 68;
  m[param::spread_x] = 24;
  m[param::odd] = -38;
  m[param::width] = 70;
  m[param::warp] = 47;
  m[param::warp_bends] = 3.7;
  m[param::comb_step] = interval;
  projected_rows(drawing, m, .001);
  projected_rows(drawing, m, .00375, true);
  if (interval == 2.05) {
    // a moving delay reweights the taps below, across and inside the group.
    auto straight = m;
    straight[param::warp] = 0;
    for (double harmonics : {2.6, 3.2, 6.5, 12.9}) {
      projected_rows(drawing, straight, .475 / harmonics);
    }
  }
  if (interval == 2) {
    projected_chord(drawing, m);
    for (bool driven : {false, true}) {
      held_outlet(drawing, m, driven);
    }
  }
  split_gain(drawing, m);
  bool paired_fade = false;

  // detaching the group repartitions the same scratch. each member keeps
  // its own phase and warp, including resets partway through a short block.
  for (auto read :
       {table_output::all, table_output::split, table_output::remainder, table_output::all}) {
    const member_shift shift{.lane = .4, .read = read, .slot = table_workspace::slots - 1};
    // the last four keys are still releasing under the new chord.
    for (unsigned block = 0; block < 4; ++block) {
      const unsigned keys = block == 3 ? 4 : 12;
      const unsigned count = block == 2 ? 23 : quantum;
      bool paired = false;
      for (unsigned note = 0; note < keys; ++note) {
        workspace->keys_left = keys - note;
        const bool cold = !workspace->owner;
        // the highest members cross the first bandwidth boundary.
        const double step = .001 + .00025 * note;
        const render_slice slice{48000, step * 48000, 0, count};
        // start on a single row before bringing the second row into the batch.
        const double y = block ? .26 : 0;
        table_position a{.1 + .07 * block, y, 0, {.17}};
        a.warp = {-.1 + .03 * note, 1 + .25 * note, .13 * block};
        auto b = a;
        auto moved = a;
        table_bands pitch({m, drawing}, step);
        table_scan::scratch storage;
        table_scan reference(m, slice, pitch, shift, a);
        table_scan shared(m, slice, pitch, shift, b, &storage, workspace.get());
        if (cold) {
          CHECK(workspace->full[shift.slot].ready());
        }
        if (read != table_output::all) {
          auto other = shift;
          other.read = table_output::group;
          moved.x = .81 - .07 * block;
          moved.y = .67;
          const bool same_warp = note != 1;
          if (!same_warp) {
            moved.warp.amount = .2;
          }
          const bool same_comb = interval == 2 || note != 2;
          if (!same_comb) {
            moved.comb.history.back() = .47;
          }
          table_scan::scratch extra;
          table_scan group(m, slice, pitch, other, moved, &extra, workspace.get());
          const bool stream = shared.can_stream({&group});
          CHECK(!stream || (same_warp && same_comb));
          paired = paired || stream;
          paired_fade = paired_fade || (stream && pitch.nominal.blend);
          for (unsigned i = 0; i < count; ++i) {
            const double phase = signal::fraction(.051 * i + .13 * note);
            const double side = .71 - phase;
            const double width = note % 2 ? .7 : 0;
            const auto pair = shared.together({&group}, i, phase, side, width);
            const auto main = reference.render(i, phase, side, width);
            CHECK(pair.main.full == main.full);
            CHECK(pair.main.selected == main.selected);
            CHECK(pair.moved == group.render(i, phase, side, width).selected);
            if (stream) {
              const auto joined = shared.plan(&group).sample(i, phase, side, width);
              CHECK(joined.full == main.full + pair.moved);
              CHECK(joined.selected == pair.moved);
            }
          }
        }
        compare_scan(reference, shared, storage, count, note);
      }

      // the small group can still share when a full row would cost more.
      CHECK(paired == (read == table_output::remainder));
      if (block) {
        CHECK(workspace->full[shift.slot].ready() == (keys == 12));
      }
      CHECK(workspace->primary[shift.slot].ready() == (read != table_output::all));
      CHECK(workspace->group[shift.slot].ready() == (read != table_output::all));
    }
  }
  CHECK(paired_fade == shares_crossfade);
}

void detached_warp(const drawing_data& drawing) {
  // detach a band while sweeping warp. the new head starts at the target
  // warp and must not jump back to the main ramp on the next host call.
  const auto render = [&](unsigned block, bool driven) {
    auto m = defaults(module_kind::table);
    m[param::clock] = 3;
    m[param::group_clock] = follow_scan;
    source_input input;
    const auto driver = [&](unsigned start) {
      input.clear(quantum);
      for (unsigned i = 0; i < quantum; ++i) {
        input.phase[i] = float(.33 * std::sin(signal::tau * 3 * (start + i) / quantum));
      }
      return driven ? &input : nullptr;
    };
    if (driven) {
      m[param::width] = 60;
    }
    table_heads heads;
    oscillator_bank bank;
    source_output out{};
    const render_slice start{48000, 441, 0, quantum};
    table_reader(start, driver(0)).render(heads, bank, {m, drawing}, out, true);

    m[param::pull] = -80;
    m[param::pull_point] = 5;
    m[param::warp] = 91;
    m[param::warp_bends] = 3.75;
    m[param::warp_focus] = 67;
    m[param::group_clock] = 0;
    m[param::group_seek] = 86;
    sample_block result;
    for (unsigned i = 0; i < quantum; i += block) {
      const auto n = std::min(block, quantum - i);
      const render_slice time{48000, 441, (quantum + i) / 48., n, i, quantum - i - n};
      table_reader(time, driver(i)).render(heads, bank, {m, drawing}, out, true);
      std::copy_n(out.detail.begin(), n, result.begin() + i);
    }
    return result;
  };

  for (bool driven : {false, true}) {
    const auto whole = render(quantum, driven);
    const auto split = render(7, driven);
    for (unsigned i = 0; i < quantum; ++i) {
      CHECK(std::abs(whole[i] - split[i]) < 1e-7);
    }
  }
}

void dense_surface() {
  std::vector<wavetable::point> points(256);
  std::array<wavetable::row, 16> rows{};
  for (unsigned i = 0; i < points.size(); ++i) {
    auto& point = points[i];
    point.at = (i % 16) / 15.;
    point.samples.resize(2048);
    for (unsigned j = 0; j < point.samples.size(); ++j) {
      point.samples[j] = float(.7 * signal::dice(2053 * i + j + 1) - .35);
    }
  }
  for (unsigned r = 0; r < rows.size(); ++r) {
    rows[r] = {r / 15., std::span(points).subspan(16 * r, 16)};
  }

  auto excess = std::vector<wavetable::row>(rows.begin(), rows.end());
  excess.back().at = .99;
  excess.push_back({1, std::span(points).first(1)});
  CHECK(!wavetable(excess, table_mode::linear).size());

  const table_group group{6, 9};
  const auto drawing = make_drawing(wavetable(rows, table_mode::spectral, nullptr, group));
  const auto& grid = drawing_as<wavetable>(drawing);
  CHECK(grid.size() == 256 && grid.rows() == 16);
  CHECK(grid.matches(rows, table_mode::spectral, group));
  CHECK(!grid.matches(rows, table_mode::spectral));
  const auto stride = grid.storage().stride;
  CHECK(stride - grid.storage().primary < 128);
  std::size_t bytes = grid.size() * (stride + 2048) * sizeof(float);
  for (unsigned r = 0; r < rows.size(); ++r) {
    CHECK(!grid.at(1, r).second);
    CHECK(!grid.at(1, r).correction);
    for (unsigned i = 0; i < 15; ++i) {
      const auto* curve = grid.at(i / 15., r).correction;
      CHECK(curve && !curve->tail.empty());
      bytes += curve->data.size() * sizeof(float) + curve->tail.size() * sizeof(std::int16_t);
    }
    if (r) {
      const double a = rows[r - 1].at, b = rows[r].at;
      const auto read = [&](double y) { return sample(drawing, .357, y, .193); };
      CHECK(std::abs(read(.5 * (a + b)) - .5 * (read(a) + read(b))) < 2e-6);
    }
  }
  CHECK(bytes < 82 * 1024 * 1024);
  for (bool moving : {false, true}) {
    held_surface(drawing, moving, 0);
    held_surface(drawing, moving, 100);
    held_surface(drawing, moving, 73, 15.5);
  }
  shared_scan(drawing);
  detached_warp(drawing);

  // editing the first frame of a row changes only its outgoing edge.
  points[16].samples[0] += .1f;
  wavetable::preparation edit(rows, table_mode::spectral, &grid, group);
  edit.advance();
  edit.advance();
  CHECK(edit.done());
  const auto updated = std::move(edit).complete();
  CHECK(updated.at(0, 1).first != grid.at(0, 1).first);
  CHECK(updated.at(0, 1).correction != grid.at(0, 1).correction);
  CHECK(updated.at(.99, 0).correction == grid.at(.99, 0).correction);
  CHECK(updated.at(.1, 1).correction == grid.at(.1, 1).correction);
}

} // namespace

void check_wavetable() {
  legacy_cycles();
  cycle_matching();
  fractional_cycles();
  high_partials();
  harmonic_group();

  // a small change in comb spacing reweights the same two bands.
  // a larger shift can bring a third band into the delayed read.
  stacked_scan(2, true);
  stacked_scan(2.05, true);
  stacked_scan(2.3, false);
  dense_surface();
}
