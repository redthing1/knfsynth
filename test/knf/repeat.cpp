#include "fixture.hpp"
#include "knf/player/instrument.hpp"

#include <cmath>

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
  spec.base[param::swing] = -20;
  grid[3].action = articulation::rest;
  spec.drawing = make_drawing(grid);
  repeat_cycle cycle;
  CHECK(!cycle.tick(spec, {-.29, straight.step, 0}).hit);
  CHECK(cycle.position().step == 3);
  CHECK(cycle.available(straight, 9000) == 6960);

  cycle.seek(spec.base, {.05, straight.step, 0});
  CHECK(!cycle.tick(spec, straight).hit);
  CHECK(cycle.available(straight, 9000) == 3600);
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
  repeat_rule rule(spec, patch.parts);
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

struct trace : note_listener {
  struct hit {
    frame time;
    key_state key;
  };

  std::vector<hit> hits;

  std::vector<gate_stamp> starts, ends;

  void ended(node_id, gate_stamp at) noexcept override {
    ends.push_back(at);
  }

  void generated(const key_state& key, gate_stamp at, int) noexcept override {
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

void mixed_input() {
  trace events;
  instrument player(rate, &events);
  auto seq = performance();
  auto& step = seq.grid.notes.emplace_back();
  step.settings.id = 8;
  step.settings.base[param::key] = 70;
  step.settings.base[param::hold] = 3;
  player.install(program::prepare(split(), seq));
  CHECK(player.current());
  player.note_on({12, 48});
  player.loop(true);
  audio(player, 6100);
  CHECK(events.hits.size() == 4 && events.hits[1].key.automatic);
  player.loop(false);
  audio(player, 6000);
  CHECK(events.hits.size() == 5 && events.hits.back().time == 12000);
  CHECK(events.hits.back().key.trigger.id == 12 && !events.hits.back().key.automatic);
  player.note_off(12);
  audio(player, 12000);
  CHECK(events.hits.size() == 5);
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
  auto& rule = patch.modulators.front();
  repeat_grid rows{};
  rows[1].pitch = 7;
  rule.drawing = make_drawing(rows);

  instrument live(rate);
  live.install(program::prepare(patch, performance()));
  live.note_on({1, 55, 90});
  const auto expected = audio(live, 24000, 113);

  trace heard;
  instrument printed(rate, &heard);
  rule.base[param::channel] = 2;
  printed.install(program::prepare(patch, performance()));
  printed.note_on({.id = 1, .key = 55, .velocity = 90, .channel = 1});
  for (unsigned step = 0; step < 4; ++step) {
    printed.note_on({.id = step + 2, .key = step == 1 ? 62 : 55, .velocity = 90, .channel = 2});
    auto hit = audio(printed, 4200);
    printed.note_off(step + 2);
    auto tail = audio(printed, 1800);
    const auto at = expected.begin() + 6000 * step;
    CHECK(std::equal(hit.begin(), hit.end(), at));
    CHECK(std::equal(tail.begin(), tail.end(), at + 4200));
  }
  CHECK(heard.hits.empty());

  // the returned gate belongs to the player, even across a clock edge.
  printed.note_on({.id = 9, .key = 59, .velocity = 77, .channel = 2});
  audio(printed, 13000);
  const auto status = printed.inspect();
  CHECK(status.current && status.current->playing.trigger.id == 9);
  CHECK(status.current->playing.gate == indefinite);
  printed.note_off(1);
  CHECK(printed.inspect().current->playing.gate == indefinite);
  printed.note_off(9);
  CHECK(printed.inspect().current->playing.gate == printed.inspect().now);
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
  sound.parts[0].inserts.emplace_back(module_kind::filter, 15);
  player.install(program::prepare(sound, performance()), false);
  audio(player, 4100);
  CHECK(events.hits.size() == 2 && events.hits.back().time == 9000);

  player.sync({18., 60, 0, true});
  audio(player, 12100);
  CHECK(events.hits.size() == 3 && events.hits.back().time == 21000);

  player.reset();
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

void assignments() {
  auto sound = fixture::simple_patch();
  auto& mod = sound.modulators.emplace_back(figure());
  sound.parts.front().rule = mod.id;
  CHECK(program::validate(sound, {}));
  sound.parts.front().rule = 3;
  CHECK(!program::validate(sound, {}));
  sound.parts.front().rule = mod.id;
  repeat_grid grid{};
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
  join_the_grid();
  held_order();
  mixed_input();
  sustained_body();
  recorded_gates();
  printed_notes();
  live_clock();
  live_assignment();
}
