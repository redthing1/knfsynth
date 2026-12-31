#include "block.hpp"
#include "fixture.hpp"
#include "knf/player/instrument.hpp"

#include <cmath>
#include <utility>

using namespace knf;
using namespace knf::player;

namespace {
constexpr double rate = 48000;
constexpr beat_span straight{0, 1. / 24000, 0};

module_spec figure() {
  module_spec rule(module_kind::repeat, 7);
  rule.drawing = make_drawing(repeat_grid{});
  rule.base[param::length] = 4;
  return rule;
}

void independent_cycles() {
  auto spec = figure();
  repeat_grid grid{};
  spec.base[param::accent_length] = 5;
  spec.base[param::swing] = 25;
  grid[1].action = articulation::tie;
  grid[1].gate = 50;
  grid[2].action = articulation::rest;
  grid[4].accent = 78;
  spec.drawing = make_drawing(grid);

  repeat_cycle cycle;
  const auto next = [&](unsigned samples) {
    CHECK(cycle.available(straight, 30000) == samples);
    cycle.advance(straight.elapsed(samples));
    return cycle.tick(spec, straight);
  };
  CHECK(cycle.tick(spec, straight).hit);
  const auto tie = next(7500);
  CHECK(!tie.release && !tie.hit);
  CHECK(next(2250).release);
  CHECK(!next(2250).hit);
  CHECK(next(7500).hit);
  CHECK(next(3150).release);
  CHECK(next(1350).hit);
  const auto& position = cycle.position();
  CHECK(position.step == 0 && position.accent == 4 && position.value == 78. / 127.);
}

void halfway() {
  auto spec = figure();
  repeat_cycle cycle;
  CHECK(cycle.tick(spec, straight).hit);
  cycle.advance(straight.elapsed(2100));
  const beat_span slow{0, 1. / 48000, 0};
  CHECK(cycle.available(slow, 10000) == 4200);
  cycle.advance(slow.elapsed(4200));
  CHECK(cycle.tick(spec, slow).release);
  CHECK(cycle.available(slow, 10000) == 3600);

  const beat_span ramp{0, 1. / 24000, 0.001 / (60 * rate)};
  const auto n = ramp.before(.25, 6000);
  CHECK(n > 5000 && n < 6000);
  CHECK(std::abs(ramp.elapsed(n) - .25) < .5 * (ramp.step + n * ramp.change));
}

void downbeat() {
  auto spec = figure();
  spec.base[param::clock] = 1;
  spec.base[param::swing] = 20;
  repeat_cycle cycle;
  const beat_span lead{-.225, straight.step, 0};
  CHECK(!cycle.tick(spec, lead).hit);
  CHECK(cycle.available(lead, 2000) == 600);
  cycle.advance(lead.elapsed(600));
  CHECK(cycle.tick(spec, lead).hit);
  CHECK(cycle.position().step == 3);

  cycle = {};
  CHECK(cycle.tick(spec, {12.3, straight.step, 0}).hit);
  CHECK(cycle.position().step == 1);

  // a beat exactly half a sample ago belongs to this sample.
  cycle = {};
  CHECK(cycle.tick(spec, {.3 + .5 * straight.step, straight.step, 0}).hit);
  CHECK(cycle.position().step == 1);
  cycle = {};
  CHECK(!cycle.tick(spec, {.3 + .5001 * straight.step, straight.step, 0}).hit);
}

void rounded_input() {
  auto spec = figure();
  spec.base[param::clock] = double(repeat_start::beat);
  project_clock project;
  project.sync({.beat = 0., .bpm = 114, .playing = true}, 0, rate, 120);
  const auto at = [&](frame sample) { return project.window(sample, rate, 120, {}); };

  // beat 20 in an item starting on beat 16. both offsets round up.
  const auto sample = [&](double beat) { return std::llround(beat * rate * 60 / 114); };
  const auto onset = sample(16) + sample(4);
  CHECK(onset == sample(20) + 1);

  repeat_cycle cycle;
  CHECK(cycle.tick(spec, at(onset)).hit);
  CHECK(cycle.position().step == 0);
  CHECK(cycle.available(at(onset), 10000) == sample(20.175) - onset);

  cycle.seek(spec, at(onset));
  CHECK(!cycle.tick(spec, at(onset)).hit);
  cycle = {};
  CHECK(!cycle.tick(spec, at(onset + 1)).hit);
}

void join_the_grid() {
  auto spec = figure();
  spec.base[param::clock] = double(repeat_start::join);
  spec.base[param::swing] = 20;
  repeat_grid grid{};
  grid[1].gate = 50;
  spec.drawing = make_drawing(grid);

  // an early or late press catches the same swung beat. the following edge
  // and the accent index remain on the song clock.
  for (int late : {-240, -2, 0, 2, 240}) {
    repeat_cycle cycle;
    const beat_span start{.3 + late * straight.step, straight.step, 0};
    CHECK(cycle.tick(spec, start).hit);
    CHECK(cycle.position().step == 1);
    const auto half = unsigned(4800 - late) / 2;
    CHECK(cycle.available(straight, 9000) == half);
    cycle.advance(straight.elapsed(half));
    CHECK(cycle.tick(spec, straight).release);
    CHECK(cycle.available(straight, 9000) == half);
    cycle.advance(straight.elapsed(half));
    CHECK(cycle.tick(spec, straight).hit);
    CHECK(cycle.position().step == 2);
  }
  // halfway from .8 to 1 beat, join selects the next edge.
  repeat_cycle halfway;
  CHECK(halfway.tick(spec, {.9, straight.step, 0}).hit);
  CHECK(halfway.position().step == 0);

  spec.base[param::swing] = -20;
  grid[3].action = articulation::rest;
  spec.drawing = make_drawing(grid);
  repeat_cycle cycle;
  CHECK(!cycle.tick(spec, {-.29, straight.step, 0}).hit);
  CHECK(cycle.position().step == 3);
  CHECK(cycle.available(straight, 9000) == 6960);

  cycle.seek(spec, {.05, straight.step, 0});
  CHECK(!cycle.tick(spec, straight).hit);
  CHECK(cycle.available(straight, 9000) == 3600);
}

void shifted_clock() {
  auto spec = figure();
  spec.base[param::length] = 3;
  spec.base[param::swing] = 20;
  spec.base[param::clock] = double(repeat_start::beat);
  repeat_grid grid{};
  grid[0].gate = grid[1].gate = 100;
  grid[0].offset = grid[2].offset = 25;
  grid[1].offset = -25;
  spec.drawing = make_drawing(grid);

  // the edges around beat zero have moved to -.15, .075 and .225.
  repeat_cycle cycle;
  CHECK(!cycle.tick(spec, {-.25, straight.step}).hit);
  CHECK(cycle.available(straight, 6000) == 2400);
  cycle.advance(straight.elapsed(2400));
  CHECK(cycle.tick(spec, straight).hit && cycle.current() == -1);
  cycle.seek(spec, straight);
  CHECK(!cycle.tick(spec, straight).hit);
  CHECK(cycle.available(straight, 6000) == 1800);

  spec.base[param::clock] = double(repeat_start::join);
  for (int early : {1, 0}) {
    cycle = {};
    CHECK(cycle.tick(spec, {.15 - early * straight.step, straight.step}).hit);
    CHECK(cycle.current() == (early ? 0 : 1));
    CHECK(cycle.available(straight, 12000) == (early ? 1801 : 10200));
  }
}

void held_order() {
  auto spec = figure();
  spec.base[param::order] = 1;
  spec.base[param::advance] = 2;
  repeat_grid grid{};
  grid[0].pitch = -12;
  grid[0].accent = 50;
  spec.drawing = make_drawing(grid);
  auto patch = fixture::simple_patch();
  patch.parts.front().rule = spec.id;
  repeat_rule rule(spec, patch);
  const std::array<key_state, 3> keys{{{{2, 64, 70}}, {{5, 55, 100}}, {{8, 60, 86}}}};
  std::array<key_state, 3> out;
  CHECK(rule.follows(keys));
  CHECK(rule.cycle.tick(spec, straight).hit);
  CHECK(rule.select(keys, out) == 1 && out[0].trigger.id == 5);
  CHECK(out[0].trigger.key == 43 && out[0].trigger.velocity == 50);
  spec.base[param::velocity] = 1;
  spec.base[param::order] = 2;
  CHECK(rule.select(keys, out) == 1 && out[0].trigger.id == 2 && out[0].trigger.velocity == 50);
  spec.base[param::order] = 3;
  for (unsigned i = 0; i < 2; ++i) {
    rule.cycle.advance(.25);
    CHECK(rule.cycle.tick(spec, straight).hit);
    CHECK(rule.select(keys, out) == 1 && out[0].trigger.id == (i ? 5u : 2u));
  }
  spec.base[param::order] = 4;
  CHECK(rule.select(keys, out) == 1 && out[0].trigger.id == 8);
  spec.base[param::order] = 0;
  CHECK(rule.select(keys, out) == 3 && out[0].trigger.id == 2);
}

void pitched_pad() {
  auto sound = fixture::simple_patch();
  auto& pad = sound.pads.emplace_back();
  pad.settings.id = 4;
  pad.key = 36;
  pad.settings.base[param::note] = 60;
  auto& rule = sound.modulators.emplace_back(figure());
  repeat_grid grid{};
  grid[0].pitch = 12;
  rule.drawing = make_drawing(grid);
  sound.parts[0].rule = rule.id;
  sound.parts[0].pad = 4;
  pattern sequence;
  auto& hit = sequence.grid.notes.emplace_back();
  hit.pad = 4;
  hit.settings.id = 5;
  hit.settings.base[param::pitch] = -2;
  hit.settings.base[param::hold] = 4;
  instrument player(rate);
  player.install(program::prepare(sound, sequence));
  player.loop(true);
  fixture::block audio;
  audio.render(player);
  const auto first = player.inspect();
  CHECK(first.current && first.pitch == 70);
  CHECK(first.current->playing.trigger.key == 70 && first.current->playing.shift == 10);
  CHECK(
      player.set({rule.id, fixture::parameter(module_kind::repeat, "on"), stroke::shared, 0})
  );
  audio.render(player);
  CHECK(player.inspect().pitch == 58);

  // A repeat brings an out-of-range strike back in range before playback.
  pad.settings.base[param::note] = 18;
  hit.settings.base[param::pitch] = -24;
  instrument low(rate);
  low.install(program::prepare(sound, sequence));
  low.loop(true);
  audio.render(low);
  const auto repeated = low.inspect();
  CHECK(repeated.current && repeated.pitch == 6);
  CHECK(repeated.current->playing.trigger.key == 6);
}

struct trace : note_listener {
  struct hit {
    frame time;
    key_state key;
  };

  struct boundary {
    frame sample;
    double beat;
    cycle_phase phase;
  };

  std::vector<hit> hits;
  std::vector<boundary> cycles;
  std::vector<gate_stamp> starts, ends;

  void cycle(node_id, frame at, double beat, cycle_phase phase) noexcept override {
    cycles.push_back({at, beat, phase});
  }

  void ended(node_id, gate_stamp at) noexcept override {
    ends.push_back(at);
  }

  void generated(const key_state& key, gate_stamp at, repeat_position) noexcept override {
    starts.push_back(at);
    hits.push_back({at.sample, key});
  }
};

patch split() {
  auto sound = fixture::simple_patch();
  sound.modulators.emplace_back(figure());
  auto& contact = sound.parts.emplace_back(sound.parts.front());
  contact.settings.id = 4;
  contact.amp.id = 5;
  contact.sources.front().module.id = 6;
  contact.rule = 7;
  return sound;
}

std::vector<float> audio(instrument& player, unsigned frames, unsigned width = 128) {
  std::vector<float> l(frames), r(frames);
  for (unsigned at = 0; at < frames; at += width) {
    const auto n = std::min(width, frames - at);
    player.render(std::span(l).subspan(at, n), std::span(r).subspan(at, n));
  }
  return l;
}

pattern performance() {
  pattern seq;
  seq.clock.base[param::bpm] = 120;
  return seq;
}

void moving_chord() {
  auto sound = split();
  auto& rule = sound.modulators.front();
  rule.base[param::order] = double(key_order::up);
  rule.base[param::advance] = 2;
  rule.base[param::length] = 6;
  rule.base[param::accent_length] = 3;
  repeat_grid grid{};
  grid[0] = {.pitch = 12, .accent = 50, .pick = -2};
  grid[2] = {.gate = 50, .accent = 70, .action = articulation::tie, .pick = -1};
  grid[3] = {.action = articulation::rest, .pick = 1};
  grid[5].pick = key_order::last;
  rule.drawing = make_drawing(grid);

  trace heard;
  instrument player(rate, &heard);
  player.install(program::prepare(sound, performance()));
  player.note_on({10, 67, 94});
  player.note_on({20, 55, 83});
  player.note_on({30, 62, 96});
  player.note_on({60, 50, 87});
  audio(player, 2400);
  CHECK(heard.hits.size() == 1);
  const auto& first = heard.hits[0].key;
  CHECK(first.trigger.id == 30 && first.trigger.key == 74 && first.trigger.velocity == 48);

  // change the voicing and edit the next step during the first gate.
  player.note_off(20);
  player.note_off(60);
  player.note_on({40, 52, 83});
  grid[1].pick = key_order::chord;
  auto edit = make_drawing(grid);
  CHECK(player.replace_drawing(rule.id, stroke::shared, edit));
  audio(player, 4700);
  CHECK(heard.ends.size() == 1 && heard.ends[0].sample == 4200);
  CHECK(heard.hits.size() == 4 && heard.hits[1].time == 6000);
  CHECK(heard.hits[1].key.trigger.id == 10 && heard.hits[2].key.trigger.id == 30);
  CHECK(heard.hits[3].key.trigger.id == 40 && heard.hits[3].key.trigger.velocity == 83);

  // lifting one note only ends its own tie. the new key waits for a hit.
  player.note_off(30);
  player.note_on({50, 59, 86});
  audio(player, 23001, 73);
  CHECK(heard.ends.size() == 5 && heard.ends[1].sample == 7100);
  CHECK(heard.ends[1].id == heard.starts[2].id);
  CHECK(heard.ends[2].sample == 15000 && heard.ends[3].sample == 15000);

  // the fifth step reaches the third key. the sixth takes the latest
  // press with the third accent, independent of the two silent steps.
  CHECK(heard.hits.size() == 6 && heard.hits[4].time == 24000);
  CHECK(heard.hits[4].key.trigger.id == 10 && heard.hits[4].key.trigger.velocity == 94);
  CHECK(heard.hits[5].key.trigger.id == 50 && heard.hits[5].key.trigger.velocity == 60);
}

void picked_strokes() {
  auto sound = split();
  auto& spec = sound.modulators.front();
  sound.parts.front().rule = spec.id;
  sound.parts.front().pad = 9;
  auto& part = sound.parts.back();
  part.pad = 10;
  part.settings.enable_strokes();
  const auto on = fixture::parameter(part.settings.kind(), "on");
  CHECK(part.settings.set(on, stroke::main, 0));
  repeat_grid grid{};
  grid[0].pick = 2;
  grid[1].pick = int(limits::held_keys);
  grid[2].pick = -int(limits::held_keys);
  grid[3].pick = key_order::last;
  spec.drawing = make_drawing(grid);
  repeat_rule rule(spec, sound);

  const std::array keys{
      key_state{{1, 69, 50, 10, true}},
      key_state{{2, 55, 48, 9, false}},
      key_state{{3, 62, 63, 10, true}},
      key_state{{4, 49, 54, 11, true}},
      key_state{{5, 60, 80, 10, false}}
  };
  std::array<key_state, keys.size()> out;
  for (node_id id : {3, 1, 2, 3}) {
    CHECK(rule.cycle.tick(spec, straight).hit);
    CHECK(rule.select(keys, out) == 1);
    CHECK(out[0].trigger.id == id && out[0].trigger.input() == keys[id - 1].trigger.input());
    rule.cycle.advance(.25);
  }
}

void fractional_edges() {
  // at 44.1 kHz a sixteenth lasts 5512.5 samples. both the gate and the
  // next hit can fall exactly halfway between samples.
  auto sound = split();
  repeat_grid grid{};
  for (auto& step : grid) {
    step.gate = 20;
  }
  sound.modulators.front().drawing = make_drawing(grid);

  for (unsigned width : {1u, 64u, 127u}) {
    trace heard;
    instrument player(44100, &heard);
    player.install(program::prepare(sound, performance()));
    player.note_on({1, 60});
    audio(player, 44100, width);
    CHECK(heard.starts.size() == 8 && heard.ends.size() == 8);
    for (unsigned i = 0; i < 8; ++i) {
      CHECK(heard.starts[i].sample == std::llround(i * 5512.5));
      CHECK(heard.ends[i].sample == std::llround(i * 5512.5 + 1102.5));
    }
  }
}

void shifted_edges() {
  auto sound = split();
  auto& rule = sound.modulators.front();
  rule.base[param::length] = 3;
  rule.base[param::swing] = 20;
  repeat_grid grid{};
  grid[0].offset = 25;
  grid[1] = {.gate = 50, .action = articulation::tie, .offset = -25};
  grid[2] = {.action = articulation::rest, .offset = 25};
  rule.drawing = make_drawing(grid);

  // press starts immediately. an odd loop flips the swing on every pass.
  // the tie releases halfway to the moved rest.
  for (unsigned width : {1u, 127u}) {
    trace heard;
    instrument player(44100, &heard);
    player.install(program::prepare(sound, performance()));
    player.note_on({1, 60});
    audio(player, 66150, width);
    CHECK(heard.starts.size() == 4 && heard.ends.size() == 4);
    for (unsigned i = 0; i < 4; ++i) {
      const double onset = 3 * i + (i % 2 ? .1 : 0.);
      CHECK(heard.starts[i].sample == std::llround(onset * 5512.5));
      CHECK(heard.ends[i].sample == std::llround((3 * i + 1.3) * 5512.5));
    }
  }
}

void live_offsets() {
  auto sound = split();
  auto& rule = sound.modulators.front();
  repeat_grid grid{};
  grid[0].gate = grid[1].gate = 50;
  rule.drawing = make_drawing(grid);

  trace heard;
  instrument player(rate, &heard);
  player.install(program::prepare(sound, performance()));
  player.note_on({1, 60});
  const auto move = [&](int offset) {
    grid[1].offset = offset;
    auto edit = make_drawing(grid);
    CHECK(player.replace_drawing(rule.id, stroke::shared, edit));
  };

  audio(player, 500);
  move(40);
  audio(player, 4300);
  CHECK(heard.ends.size() == 1 && heard.ends[0].sample == 4200);

  // pull the pending hit behind the playhead, then push it forward again.
  // the late hit plays once and the third stays on the grid.
  move(-40);
  audio(player, 200);
  move(40);
  audio(player, 7001);
  CHECK(heard.hits.size() == 3 && heard.hits[2].time == 12000);
  const auto late = heard.hits[1].time;
  CHECK(late >= 4800 && late < 4800 + dsp::quantum);
  CHECK(heard.ends.size() == 2 && heard.ends[1].sample == std::llround((late + 12000) * .5));
}

void cycle_edges() {
  auto sound = split();
  auto& rule = sound.modulators.front();
  rule.base[param::clock] = double(repeat_start::join);
  rule.base[param::swing] = 20;
  repeat_grid grid{};
  grid[0] = {.gate = 50, .action = articulation::tie};
  grid[1].action = grid[2].action = articulation::rest;
  rule.drawing = make_drawing(grid);

  // joining at the last hit gives a partial lead-in. every gate spans
  // step zero, so none of the cycle boundaries coincide with an attack.
  trace heard;
  instrument player(rate, &heard);
  player.install(program::prepare(sound, performance()));
  player.sync({.8, 120, 0, true});
  player.note_on({1, 60});
  audio(player, 52800, 73);
  CHECK(heard.cycles.size() == 2 && heard.hits.size() == 3);
  CHECK(heard.ends.size() == 2);
  CHECK(heard.cycles[0].phase == cycle_phase::start && heard.cycles[0].sample == 4800);
  CHECK(heard.cycles[1].phase == cycle_phase::wrap && heard.cycles[1].sample == 28800);
  CHECK(heard.starts[1].sample == 24000 && heard.ends[1].sample == 32400);

  // a host loop, then a key-up, each land exactly on a boundary before
  // the next step has rendered. both complete a pass without a new attack.
  player.sync({0., 120, 0, true});
  audio(player, 24000);
  player.note_off(1);
  CHECK(heard.cycles.size() == 5);
  CHECK(heard.cycles[2].phase == cycle_phase::finish && heard.cycles[2].sample == 52800);
  CHECK(heard.cycles[3].phase == cycle_phase::start && heard.cycles[3].sample == 52800);
  CHECK(heard.cycles[4].phase == cycle_phase::finish && heard.cycles[4].sample == 76800);
  CHECK(std::abs(heard.cycles[4].beat - 3.2) < 1e-10);
}

void cycle_edits() {
  trace heard;
  instrument player(rate, &heard);
  player.install(program::prepare(split(), performance()));
  player.note_on({1, 60});
  audio(player, 100);
  const auto length = fixture::parameter(module_kind::repeat, "length");
  CHECK(player.set({7, length, stroke::shared, 2}));
  audio(player, 11901);
  CHECK(heard.cycles.size() == 3);
  CHECK(heard.cycles[1].phase == cycle_phase::cancel && heard.cycles[1].sample == 100);
  CHECK(heard.cycles[2].phase == cycle_phase::start && heard.cycles[2].sample == 12000);
  CHECK(!heard.ends.empty() && heard.ends.front().sample == 4200);

  const auto channel = fixture::parameter(module_kind::repeat, "channel");
  CHECK(player.set({7, channel, stroke::shared, 2}));
  audio(player, 24000);
  CHECK(heard.cycles.size() == 4 && heard.cycles.back().phase == cycle_phase::cancel);
}

void mixed_input() {
  trace events;
  instrument player(rate, &events);
  auto seq = performance();
  auto& step = seq.grid.notes.emplace_back();
  step.settings.id = 8;
  step.settings.base[param::key] = 70;
  step.settings.base[param::hold] = 3;
  step.holds = {{9, .75}};

  auto sound = split();
  repeat_grid grid{};
  grid[1].pick = -1;
  grid[2].pick = 2;
  sound.modulators.front().drawing = make_drawing(grid);
  sound.modulators.emplace_back(module_kind::macro, 9);
  player.install(program::prepare(sound, seq));
  CHECK(player.current());
  player.note_on({12, 48});
  player.loop(true);
  audio(player, 6100);
  CHECK(events.hits.size() == 3 && events.hits.back().key.from_pattern());
  const auto* generated = player.inspect().current;
  CHECK(generated && generated->playing.rule == 7 && generated->locks[1] == .75);
  player.loop(false);
  audio(player, 6000);
  CHECK(events.hits.size() == 4 && events.hits.back().time == 12000);
  CHECK(events.hits.back().key.trigger.id == 12 && !events.hits.back().key.from_pattern());
  player.note_off(12);
  audio(player, 12000);
  CHECK(events.hits.size() == 4);
}

void held_controls() {
  auto sound = split();
  sound.modulators.emplace_back(module_kind::macro, 9);
  auto& lfo = sound.modulators.emplace_back(module_kind::lfo, 10);
  lfo.base[param::clock] = 2;

  auto seq = performance();
  auto& input = seq.grid.notes.emplace_back();
  input.settings.id = 8;
  input.settings.base[param::hold] = 4;
  input.holds = {{9, .75}};

  repeat_grid grid{};
  grid[0].holds = {{9, .25}, {10, -.5}};
  grid[1].action = articulation::tie;
  auto& rule = sound.modulators.front();
  rule.drawing = make_drawing(grid);

  instrument player(rate);
  player.install(program::prepare(sound, seq));
  CHECK(player.current());
  player.loop(true);
  audio(player, 100);
  const auto* note = player.inspect().current;
  CHECK(note && note->playing.rule == rule.id);
  CHECK(note->locks[1] == .25 && note->locks[2] == -.5);

  // a live edit belongs to the next attack. a tie doesn't sample again.
  grid[0].holds.clear();
  grid[1].holds = {{9, 1}};
  auto edit = make_drawing(grid);
  CHECK(player.replace_drawing(rule.id, stroke::shared, edit));
  edit = {};
  audio(player, 6000);
  CHECK(player.inspect().current == note && note->locks[1] == .25);
  audio(player, 6000);
  CHECK(player.inspect().current->locks[1] == .75);

  // validate references even on parked steps and incremental updates.
  grid.back().holds = {{9, -.25}};
  edit = make_drawing(grid);
  CHECK(!player.replace_drawing(rule.id, stroke::shared, edit));
  grid.back().holds = {{7, .25}};
  rule.drawing = make_drawing(grid);
  CHECK(!program::validate(sound, seq));
}

void sustained_body() {
  trace events;
  instrument player(rate, &events), reference(rate);
  auto sound = split();
  player.install(program::prepare(sound, performance()));
  player.solo(1);
  reference.install(program::prepare(fixture::simple_patch(), performance()));
  player.note_on({1, 55, 90});
  reference.note_on({1, 55, 90});
  const auto expected = audio(reference, 24000, 31);
  CHECK(audio(player, 24000, 127) == expected);
  CHECK(events.hits.size() == 4);
  for (unsigned i = 0; i < 4; ++i) {
    CHECK(events.hits[i].time == 6000 * i);
  }

  instrument tiny(rate);
  tiny.install(program::prepare(sound, performance()));
  tiny.note_on({1, 55, 90});
  player.reset();
  player.solo(0);
  player.note_on({1, 55, 90});
  const auto normal = audio(player, 24000, 128);
  CHECK(normal != expected);
  CHECK(audio(tiny, 24000, 1) == normal);
}

void recorded_gates() {
  trace heard;
  instrument source(rate, &heard);
  auto patch = split();
  repeat_grid grid{};
  grid[1].action = articulation::tie;
  grid[1].gate = 50;
  patch.modulators.front().drawing = make_drawing(grid);

  // even an attack that goes silent in 10 ms owns its full musical gate.
  auto& amp = patch.parts.back().amp.base;
  amp[param::length] = 10;
  amp[param::r] = 1;
  source.install(program::prepare(patch, performance()));
  source.note_on({1, 48, 99});
  source.note_on({2, 50, 101});
  audio(source, 3001);
  source.note_off(1);
  CHECK(heard.ends.size() == 1 && heard.ends.front().sample == 3001);
  CHECK(heard.ends.front().id == heard.starts.front().id);
  audio(source, 4499);
  source.sync({.beat = .3125, .bpm = 60, .playing = true});
  audio(source, 3001, 1);
  CHECK(heard.starts.size() == 2 && heard.ends.size() == 2);
  CHECK(heard.ends.back().id == heard.starts.back().id);
  CHECK(heard.ends.back().sample == 10500);
  CHECK(std::abs(heard.ends.back().beat - .375) < 1e-10);

  audio(source, 6600);
  CHECK(heard.starts.size() == 3 && heard.ends.size() == 2);
  source.panic();
  CHECK(heard.ends.size() == 3 && heard.ends.back().id == heard.starts.back().id);
  CHECK(heard.ends.back().sample == 17101);
}

void printed_notes() {
  auto patch = split();
  patch.parts.back().settings.base[param::stack] = 3;
  auto& rule = patch.modulators.front();
  repeat_grid rows{};
  rows[0] = {.accent = 90, .pick = key_order::chord};
  rows[1] = {.gate = 50, .accent = 70, .action = articulation::tie};
  rows[2] = {.accent = 80, .action = articulation::rest};
  rows[3] = {.pitch = 7, .gate = 55, .accent = 110, .pick = -1};
  rows[4] = {.pitch = -12, .accent = 60};
  rows[5].action = articulation::rest;
  rows[6].pitch = 2;
  rows[7] = {.gate = 40, .action = articulation::tie};
  rule.base[param::order] = double(key_order::up);
  rule.base[param::length] = 8;
  rule.base[param::accent_length] = 5;
  rule.base[param::clock] = double(repeat_start::beat);
  rule.drawing = make_drawing(rows);

  auto& pressure = patch.routes.emplace_back();
  pressure.settings.id = 8;
  pressure.from = ids::pressure;
  pressure.to = 6;
  pressure.port = fixture::parameter(module_kind::osc, "level");
  pressure.settings.base[param::amount] = -40;

  trace take, heard;
  instrument live(rate, &take), printed(rate, &heard);
  live.install(program::prepare(patch, performance()));
  rule.base[param::channel] = 2;
  printed.install(program::prepare(patch, performance()));

  // replay the recorded gates on channel 2. channel 1 still plays the
  // direct part and drives the independent five-step accent cycle.
  unsigned start = 0, end = 0;
  const auto until = [&](frame target) {
    const auto first = live.inspect().now;
    const auto expected = audio(live, unsigned(target - first), 113);
    const auto compare = [&](frame at) {
      const auto from = printed.inspect().now;
      CHECK(from <= at && at <= target);
      const auto actual = audio(printed, unsigned(at - from));
      CHECK(std::equal(actual.begin(), actual.end(), expected.begin() + (from - first)));
    };
    while (start < take.starts.size() || end < take.ends.size()) {
      if (start == take.starts.size() ||
          (end < take.ends.size() && take.ends[end].sample <= take.starts[start].sample)) {
        compare(take.ends[end].sample);
        printed.note_off(100 + take.ends[end++].id);
      } else {
        compare(take.starts[start].sample);
        auto key = take.hits[start].key.trigger;
        key.id = 100 + take.starts[start++].id;
        key.channel = 2;
        printed.note_on(key);
      }
    }
    compare(target);
  };

  for (auto* player : {&live, &printed}) {
    player->sync({0., 120, 0, true});
    player->note_on({.id = 1, .key = 55, .velocity = 90, .channel = 1});
    player->note_on({.id = 2, .key = 62, .velocity = 100, .channel = 1});
  }
  until(3301);
  for (auto* player : {&live, &printed}) {
    player->pitch_bend(.5);
    player->aftertouch(.7);
  }
  until(7001);
  live.note_off(1);
  printed.note_off(1);
  const auto sync = [&](frame at, transport change) {
    until(at);
    live.sync(change);
    printed.sync(change);
  };
  sync(24000, {1., 60, 0, true});
  sync(30000, {4., 120, 0, true});
  sync(45000, {4.625, 120, 0, false});
  until(90600);
  CHECK(take.starts.size() == 9 && take.ends.size() == 9);
  CHECK(take.ends[0].sample == 7001 && take.ends[1].sample == 9000);
  CHECK(take.cycles.size() == 4 && take.cycles[1].phase == cycle_phase::cancel);
  CHECK(take.cycles.back().sample == 78000 && take.cycles.back().phase == cycle_phase::wrap);
  CHECK(std::abs(take.cycles.back().beat - 3.125) < 1e-10);
  CHECK(heard.hits.empty() && heard.cycles.empty());

  // the returned gate belongs to the player, even across a clock edge.
  printed.note_on({.id = 9, .key = 59, .velocity = 77, .channel = 2});
  audio(printed, 13000);
  const auto status = printed.inspect();
  CHECK(status.current && status.current->playing.trigger.id == 9);
  CHECK(status.current->playing.gate == indefinite);
  printed.note_off(2);
  CHECK(printed.inspect().current->playing.gate == indefinite);
  printed.note_off(9);
  CHECK(printed.inspect().current->playing.gate == printed.inspect().now);
}

void independent_inputs() {
  for (const auto mode : {phase_mode::free, phase_mode::random, phase_mode::resume}) {
    auto sound = split();
    sound.modulators.front().base[param::channel] = 3;
    sound.parts.front().settings.base[param::key_role] = double(key_role::highest);
    auto& oscillator = sound.parts.front().sources.front().module.base;
    oscillator[param::restart] = double(mode);
    sound.parts.front().amp.base[param::r] = 4;

    instrument plain(rate), layered(rate);
    for (auto* player : {&plain, &layered}) {
      player->install(program::prepare(sound, performance()));
      player->solo(1);
      player->note_on({1, 53});
      audio(*player, 1600);
      player->note_off(1);
      audio(*player, 6400);
      CHECK(player->inspect().count == 0);
    }

    // the first oscillator is idle when the answer arrives. the answer must
    // neither take its free clock nor change the next starting phase.
    layered.note_on({.id = 2, .key = 72, .channel = 3});
    CHECK(audio(plain, 256) == audio(layered, 256));
    for (auto* player : {&plain, &layered}) {
      player->note_on({3, 57});
      const auto* note = player->inspect().current;
      CHECK(note && note->turn == 1 && note->held_slot == 0 && note->slot == 0);
    }
    CHECK(layered.inspect().count == 2);
    CHECK(audio(plain, 2048) == audio(layered, 2048));

    // recompile while both inputs are sounding in their own first slot.
    for (auto* player : {&plain, &layered}) {
      player->install(program::prepare(sound, performance()), false);
    }
    layered.note_on({.id = 4, .key = 69, .channel = 3});
    CHECK(audio(plain, 2048) == audio(layered, 2048));
  }
}

void direct_random() {
  auto sound = split();
  std::swap(sound.parts[0].rule, sound.parts[1].rule);
  auto& link = sound.routes.emplace_back();
  link.settings.id = 8;
  link.from = ids::random;
  link.to = 6;
  link.port = fixture::parameter(module_kind::osc, "pitch");
  link.settings.base[param::amount] = 12;

  // bypassing Repeat on the first layer leaves the other hand's Random intact.
  instrument steady(rate), edited(rate);
  for (auto* player : {&steady, &edited}) {
    player->install(program::prepare(sound, performance()));
    player->solo(4);
    player->note_on({1, 53});
  }
  CHECK(audio(steady, 512) == audio(edited, 512));
  const auto on = fixture::parameter(module_kind::repeat, "on");
  CHECK(edited.set({7, on, stroke::shared, 0}));
  steady.note_on({2, 57});
  edited.note_on({2, 57});
  CHECK(audio(steady, 512) == audio(edited, 512));
}

void resume_steps() {
  auto sound = split();
  sound.parts.front().rule = 7;
  auto& rule = sound.modulators.front();
  rule.base[param::channel] = 3;
  rule.base[param::swing] = 25;
  const auto playback = fixture::parameter(module_kind::repeat, "playback");

  // listen to MIDI across a tempo change. switch back just before the third attack.
  trace heard;
  instrument player(rate, &heard);
  player.install(program::prepare(sound, performance()));
  audio(player, 37);
  player.note_on({2, 48});
  audio(player, 9000, 31);
  player.sync({.375, 60, 0, true});
  audio(player, 5999, 127);
  CHECK(heard.hits.empty());

  CHECK(player.set({7, playback, stroke::shared, 0}));
  audio(player, 2);
  CHECK(heard.hits.size() == 1 && heard.hits.front().time == 15037);
  CHECK(heard.hits.front().key.trigger.key == 48);
}

void live_clock() {
  trace events;
  instrument player(rate, &events);
  auto sound = split();
  player.install(program::prepare(sound, performance()));
  player.sync({0., 120, 0, true});
  player.note_on({2, 48});
  audio(player, 3000);

  // half a step elapsed at 120. a slow second half adds 6000 frames.
  player.sync({.125, 60, 0, true});
  audio(player, 2000);
  sound.parts[0].inserts.emplace_back(module_spec{module_kind::filter, 15});
  player.install(program::prepare(sound, performance()), false);
  audio(player, 4100);
  CHECK(events.hits.size() == 2 && events.hits.back().time == 9000);

  player.sync({18., 60, 0, true});
  audio(player, 12100);
  CHECK(events.hits.size() == 3 && events.hits.back().time == 21000);
  CHECK(events.cycles.size() == 1 && events.cycles.front().phase == cycle_phase::start);

  player.reset();
  CHECK(events.cycles.size() == 2 && events.cycles.back().phase == cycle_phase::cancel);
  events.hits.clear();
  sound.modulators[0].base[param::clock] = 1;
  player.install(program::prepare(sound, performance()));
  player.sync({4.125, 120, 0, true});
  player.note_on({2, 48});
  audio(player, 3001);
  CHECK(events.hits.size() == 1 && events.hits.back().time == 3000);
  player.sync({-.25, 120, 0, true});
  audio(player, 20);
  CHECK(events.hits.size() == 2 && events.hits.back().time == 3001);
}

void live_assignment() {
  auto sound = split();
  sound.parts[0].rule = 7;
  trace events;
  instrument player(rate, &events);
  player.install(program::prepare(sound, performance()));
  player.note_on({1, 52});
  audio(player, 103);
  CHECK(events.hits.size() == 1 && player.inspect().current->playing.rule == 7);
  const auto on = fixture::parameter(module_kind::repeat, "on");
  CHECK(player.set({7, on, stroke::shared, 0}));
  audio(player, 201);
  auto current = player.inspect().current;
  CHECK(current && !current->playing.rule && current->start == 103);
  CHECK(player.set({7, on, stroke::shared, 1}));
  audio(player, 44);
  CHECK(events.hits.size() == 2 && events.hits.back().time == 304);

  player.install(program::prepare(fixture::simple_patch(), performance()), false);
  audio(player, 101);
  current = player.inspect().current;
  CHECK(current && !current->playing.rule && current->start == 348);
  player.note_off(1);
  audio(player, 48000);
  CHECK(!player.inspect().count);
}

void separate_during_tie() {
  auto shared = split();
  shared.parts.front().rule = 7;
  repeat_grid grid{};
  grid[1].action = articulation::tie;
  grid[1].gate = 50;
  shared.modulators.front().drawing = make_drawing(grid);

  auto divided = shared;
  auto copy = divided.modulators.front();
  copy.id = 8;
  divided.modulators.push_back(copy);
  divided.parts.back().rule = copy.id;
  const std::array origins{phase_copy{8, 7}};

  trace heard;
  instrument player(rate, &heard), reference(rate);
  for (auto* voice : {&player, &reference}) {
    voice->install(program::prepare(shared, performance()));
    voice->solo(divided.parts.back().settings.id);
    voice->note_on({1, 52});
    voice->note_on({2, 59});
    audio(*voice, 2107);
  }

  // the new part finishes what it was already sounding. the recording
  // still has just one attack and one release per key.
  player.install(program::prepare(divided, performance()), false, origins);
  const auto tied = audio(player, 9893);
  CHECK(std::abs(tied.front()) > 1e-5);
  CHECK(tied == audio(reference, 9893));
  CHECK(heard.hits.size() == 2 && heard.ends.size() == 2);
  CHECK(heard.ends[0].sample == 9000 && heard.ends[1].sample == 9000);
  CHECK(heard.cycles.size() == 1);

  audio(player, 111);
  CHECK(heard.hits.size() == 6);
  for (unsigned i = 2; i < 6; ++i) {
    CHECK(heard.hits[i].time == 12000);
    CHECK(heard.hits[i].key.rule == (i < 4 ? 7 : 8));
  }
  // no audio callback between undo and redo.
  const auto voices = player.inspect().count;
  player.install(program::prepare(shared, performance()), false);
  player.install(program::prepare(divided, performance()), false, origins);
  audio(player, 10);
  CHECK(player.inspect().count == voices);
  CHECK(heard.hits.size() == 6);

  // a split must not steal a held key. the separated part can join on
  // the next real attack when all slots are in use.
  player.install(program::prepare(shared, performance()));
  player.note_on({1, 48});
  audio(player, 103);
  divided.output.base[param::voices] = 1;
  player.install(program::prepare(divided, performance()), false, origins);
  audio(player, 11);
  CHECK(player.inspect().count == 1 && player.inspect().current->playing.rule == 7);
}

void reassign_during_tie() {
  auto sound = split();
  repeat_grid grid{};
  grid[1].action = articulation::tie;
  grid[1].gate = 50;
  sound.modulators.front().drawing = make_drawing(grid);
  for (unsigned i = 0; i < 2; ++i) {
    auto& pad = sound.pads.emplace_back();
    pad.settings.id = 9 + i;
    pad.key = 36 + i;
    sound.parts[i].pad = pad.settings.id;
    sound.parts[i].rule = 7;
  }

  trace heard;
  instrument player(rate, &heard);
  player.install(program::prepare(sound, performance()));
  player.note_on({1, 36});
  player.note_on({2, 37});
  audio(player, 3201);
  CHECK(heard.starts.size() == 2 && heard.ends.empty());

  // detaching the second pad must leave the first pad's tie intact.
  sound.parts.back().rule = 0;
  auto before = player.install(program::prepare(sound, performance()), false);
  CHECK(heard.cycles.size() == 2 && heard.cycles.back().phase == cycle_phase::cancel);
  CHECK(heard.ends.size() == 1 && heard.ends[0].id == heard.starts[1].id);
  CHECK(heard.ends[0].sample == 3201);
  audio(player, 7000);
  CHECK(heard.ends.size() == 2 && heard.ends[1].id == heard.starts[0].id);
  CHECK(heard.ends[1].sample == 9000);

  // returning to an audition after key-up must not resume a stale step.
  player.note_off();
  player.install(std::move(before), false);
  player.note_on({3, 36});
  audio(player, 100);
  CHECK(heard.starts.size() == 3 && heard.starts.back().sample == 10201);
}

void remove_repeat_target() {
  for (bool replace : {false, true}) {
    trace heard;
    instrument player(rate, &heard);
    auto sound = split();
    player.install(program::prepare(sound, performance()));
    player.note_on({1, 55});
    audio(player, 3201);

    sound.parts.back().rule = 0;
    if (replace) {
      sound.modulators.front() = module_spec(module_kind::lfo, 7);
    }
    player.install(program::prepare(sound, performance()), false);
    CHECK(heard.ends.size() == 1 && heard.ends.front().sample == 3201);
    audio(player, 24000);
    player.note_off();
    CHECK(heard.ends.size() == 1 && heard.starts.size() == 1);
    CHECK(heard.cycles.size() == 2 && heard.cycles.back().phase == cycle_phase::cancel);
  }
}

void assignments() {
  auto sound = fixture::simple_patch();
  auto& mod = sound.modulators.emplace_back(figure());
  sound.parts.front().rule = mod.id;
  CHECK(program::validate(sound, {}));
  sound.parts.front().rule = 3;
  CHECK(!program::validate(sound, {}));
  sound.parts.front().rule = mod.id;
  repeat_grid grid{};
  for (int rank : {0, int(limits::held_keys) + 1, -int(limits::held_keys) - 1}) {
    grid[0].pick = rank;
    mod.drawing = make_drawing(grid);
    CHECK(!program::validate(sound, {}));
  }
  for (int sign : {-1, 1}) {
    grid[0] = {.offset = sign * int(limits::repeat_offset)};
    mod.drawing = make_drawing(grid);
    CHECK(program::validate(sound, {}));
    grid[0].offset += sign;
    mod.drawing = make_drawing(grid);
    CHECK(!program::validate(sound, {}));
  }
  grid[0] = {};
  grid[22].accent = 0;
  mod.drawing = make_drawing(grid);
  CHECK(!program::validate(sound, {}));
}
} // namespace

void check_repeat() {
  assignments();
  independent_cycles();
  halfway();
  downbeat();
  rounded_input();
  join_the_grid();
  shifted_clock();
  held_order();
  pitched_pad();
  moving_chord();
  picked_strokes();
  fractional_edges();
  shifted_edges();
  live_offsets();
  cycle_edges();
  cycle_edits();
  mixed_input();
  held_controls();
  sustained_body();
  recorded_gates();
  printed_notes();
  independent_inputs();
  direct_random();
  resume_steps();
  live_clock();
  live_assignment();
  separate_during_tie();
  reassign_during_tie();
  remove_repeat_target();
}
