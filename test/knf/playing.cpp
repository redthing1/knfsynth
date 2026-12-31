#include "fixture.hpp"
#include "knf/player/keyboard.hpp"
#include "knf/player/voices.hpp"

#include <cmath>

using namespace knf;
using namespace knf::player;

namespace {
constexpr double rate = 48000;

strike key(node_id id, int pitch, frame end = indefinite) {
  const auto owner = end == indefinite ? key_owner::player : key_owner::pattern;
  return {{{id, pitch, 87}, end, owner}, nullptr, 0};
}

void host_beats() {
  project_clock clock;
  const transport start{-.25, 120, .001, true};
  clock.sync(start, 0, rate, 70);
  CHECK(clock.has_beats(true));
  CHECK(clock.beat_at(0, rate) == -.25);
  // tempo_inc applies after each sample, including across a block boundary.
  const double position = -.25 + (120. * 750 + .001 * 749 * 750 * .5) / (60 * rate);
  CHECK(std::abs(clock.beat_at(750, rate) - position) < 1e-12);
  clock.sync({position, 120.75, .001, true}, 750, rate, 70);
  const auto before = clock.beat_at(895, rate);
  clock.sync({{}, 90, 0, true}, 895, rate, 70);
  CHECK(std::abs(clock.beat_at(895, rate) - before) < 1e-12);

  clock.sync({22., 90, 0, true}, 1200, rate, 70);
  CHECK(clock.beat_at(1200, rate) == 22.);
  clock.sync({22., 90, 0, false}, 1200, rate, 70);
  CHECK(!clock.has_beats(true) && clock.has_beats(false));
  clock.sync({22., 90, 0, false}, 1320, rate, 70);
  CHECK(std::abs(clock.beat_at(49200, rate) - 23.5) < 1e-12);

  clock.sync({0., 0, 0, true}, 49200, rate, 60);
  CHECK(clock.beat_at(97200, rate) == 1.);
  clock.sync({}, 97200, rate, 70);
  CHECK(!clock.has_beats(false));
}

void host_seconds() {
  project_clock clock;
  CHECK(clock.seconds_at(rate, rate, .5, false) == 1);
  CHECK(clock.seconds_at(rate, rate, .5, true) == .5);
  clock.sync({{}, 0, 0, true, -.25}, rate, rate, 70);
  CHECK(!clock.has_beats(false));
  CHECK(clock.seconds_at(rate * 2, rate, .5, true) == .75);

  clock.sync({32, 95, 0, true, 24}, rate * 2, rate, 70);
  clock.sync({34, 151, 0, true}, rate * 3, rate, 70);
  CHECK(clock.seconds_at(rate * 4, rate, .5, true) == 26);
  clock.sync({35, 151, 0, false, 26}, rate * 4, rate, 70);
  CHECK(clock.seconds_at(rate * 5, rate, .5, false) == 27);
  CHECK(clock.seconds_at(rate * 5, rate, .5, true) == .5);
}

void timeline_boundaries() {
  pattern p;
  p.clock.base[param::bpm] = 120;
  p.clock.base[param::swing] = 25;
  p.grid.notes.resize(3);
  p.grid.notes[0].position = 1;
  p.grid.notes[1].position = 0;
  p.grid.notes[2].position = 1;

  timeline clock;
  clock.rebuild(p, rate);
  clock.rewind(true);
  CHECK(clock.next() == &p.grid.notes[1]);
  CHECK(!clock.next());
  CHECK(clock.available(10000) == 7500);
  clock.position += 7500;
  CHECK(clock.next() == &p.grid.notes[0]);
  CHECK(clock.next() == &p.grid.notes[2]);
  CHECK(!clock.next());
  clock.follow(rate * tempo{60}.seconds());
  CHECK(clock.position == 15000 && !clock.next());
  clock.follow(rate * tempo{120}.seconds());
  CHECK(clock.position == 7500 && !clock.next());

  // rebuilding the same grid must never round the cursor back a frame.
  for (frame cursor : {27, 101, 4917, 7500}) {
    clock.position = cursor;
    clock.rebuild(p, rate);
    CHECK(clock.position == cursor);
  }

  p.clock.base[param::bpm] = 60;
  clock.rebuild(p, rate);
  CHECK(clock.position == 15000);
  clock.position = 192000;
  CHECK(clock.next() == &p.grid.notes[1]);
  clock.rebuild(p, rate, 120);
  clock.rewind(true);
  CHECK(clock.next() == &p.grid.notes[1]);
  CHECK(clock.available(10000) == 7500);
  CHECK(p.clock.base.bpm() == 60);
}

void legato() {
  auto settings = defaults(module_kind::main);
  settings[param::mode] = 2;
  settings[param::glide] = 100;
  voices bank;
  auto* first = bank.press(key(1, 48), settings, 0, rate);
  CHECK(first && first->start == 0);
  CHECK(!bank.press(key(2, 60, 8000), settings, 2400, rate));
  CHECK(bank.size() == 1);
  bank.key_pressure(1, .65, 2800);
  bank.key_pressure(2, .4, 3200);
  CHECK(!first->playing.pressure);

  // editing the knob mid-slide applies to the next transition.
  settings[param::glide] = 200;
  CHECK(first->pitch(4800, rate) == 54);

  bank.release(0, 4800, true);
  bank.expire(settings, 4800, rate);
  CHECK(first->playing.trigger.id == 1);
  CHECK(first->playing.pressure == .65);
  CHECK(first->playing.gate == indefinite);
  CHECK(first->pitch(4800, rate) == 54);
  CHECK(first->pitch(9600, rate) == 51);
  CHECK(first->pitch(14400, rate) == 48);

  settings[param::glide] = 1000;
  CHECK(first->pitch(14400, rate) == 48);
  bank.release(1, 14600);
  bank.expire(settings, 14600, rate);
  CHECK(first->playing.gate == 14600);
  bank.key_pressure(1, 0, 14600);
  CHECK(first->playing.pressure == .65);
}

void stepped_glide() {
  auto settings = defaults(module_kind::main);
  settings[param::mode] = 2;
  settings[param::glide] = 100;
  settings[param::glide_snap] = 100;
  voices bank;
  auto* lead = bank.press(key(1, 48), settings, 0, rate);
  CHECK(!bank.press(key(2, 52), settings, 1000, rate));
  settings[param::glide_snap] = 50;
  CHECK(lead && !lead->start && bank.size() == 1);
  CHECK(lead->pitch(1599, rate) == 48);
  CHECK(lead->pitch(1601, rate) == 49);
  CHECK(lead->pitch(2799, rate) == 49);
  CHECK(lead->pitch(3400, rate) == 50);

  // Release halfway through. The two remaining steps take the whole glide time.
  bank.release(2, 3400);
  bank.expire(settings, 3400, rate);
  CHECK(lead->pitch(3400, rate) == 50);
  CHECK(lead->pitch(4000, rate) == 50);
  CHECK(lead->pitch(4300, rate) == 49.75);
  CHECK(lead->pitch(5800, rate) == 49);
  CHECK(lead->pitch(8200, rate) == 48);

  // An unfinished step can reverse direction without a jump.
  bank.press(key(3, 52), settings, 9000, rate);
  CHECK(lead->pitch(9450, rate) == 48.25);
  bank.release(3, 9450);
  bank.expire(settings, 9450, rate);
  CHECK(lead->pitch(9450, rate) == 48.25);
  CHECK(lead->pitch(11850, rate) == 48.125);

  // A tuned key can still bend while the slide moves in semitones.
  settings[param::glide_snap] = 100;
  bank.press(key(4, 52), settings, 15000, rate);
  bank.key_tuning(4, .5, 15000);
  CHECK(lead->pitch(16200, rate) == 49.125);
  CHECK(lead->pitch(16500, rate) == 49.15625);
  CHECK(lead->pitch(19800, rate) == 52.5);
}

void tuned_legato() {
  auto settings = defaults(module_kind::main);
  settings[param::mode] = 2;
  settings[param::glide] = 100;
  voices bank;
  auto* lead = bank.press(key(1, 48), settings, 0, rate);
  bank.key_tuning(1, .5, 0);
  CHECK(lead && lead->pitch(0, rate) == 48.5);

  bank.press(key(2, 60), settings, 480, rate);
  bank.key_tuning(2, -.5, 480);
  CHECK(lead->pitch(480, rate) == 48.5);
  bank.key_tuning(1, 1.25, 640);
  CHECK(lead->pitch(2880, rate) == 54);
  bank.release(2, 2880);
  bank.expire(settings, 2880, rate);
  CHECK(lead->pitch(2880, rate) == 54);
  CHECK(lead->pitch(7680, rate) == 49.25);
  bank.release(1, 8000);
  bank.key_tuning(1, 0, 8000);
  CHECK(lead->pitch(8000, rate) == 49.25);
}

void keyboard_lifetime() {
  keyboard input;
  const auto first = input.press({4, 60, 80}, 91).front().handle;
  const auto second = input.press({4, 60, 82}, 81).front().handle;
  CHECK(first != second);
  CHECK(input.pressure({-2}, .375).empty());
  CHECK(input.pressure({}, NAN).empty());
  const auto one = input.pressure({-1, -1, 82}, .375);
  CHECK(one.size() == 1 && one[0].handle == second && one[0].value == .375);
  const auto pitch = input.tuning({-1, -1, 80}, -2.25);
  CHECK(pitch.size() == 1 && pitch[0].handle == first && pitch[0].value == -2.25);
  CHECK(pitch[0].type == key_action::kind::key_tuning);
  CHECK(input.midi(0xa3, 60, 121).empty());
  CHECK(input.midi(0xa4, 61, 127).empty());
  const auto both = input.midi(0xa4, 60, 73);
  CHECK(both.size() == 2 && both[0].handle == first && both[1].handle == second);
  CHECK(both[0].type == key_action::kind::key_pressure && both[0].value == 73 / 127.);
  CHECK(input.release({4, 60, 80}).front().handle == first);
  CHECK(input.release({4, 60, 80}).empty());
  CHECK(input.release({-1, 60}).front().handle == second);

  input.midi(0xb2, 64, 127);
  for (unsigned i = 0; i < limits::held_keys; ++i) {
    const auto down = input.midi(0x92, 43, 88);
    CHECK(down.size() == 1);
    const auto id = down.front().handle;
    const auto lift = input.midi(0x82, 43, 0);
    CHECK(lift.size() == 1 && lift.front().type == key_action::kind::key_sustain);
    CHECK(lift.front().handle == id);
    CHECK(input.midi(0x82, 43, 0).empty());
  }
  const auto wheel = input.midi(0xb2, 1, 95);
  CHECK(wheel.size() == 1 && wheel.front().type == key_action::kind::wheel);
  CHECK(wheel.front().value == 95);
  const auto actions = input.midi(0xb2, 121, 0);
  CHECK(actions.size() == keyboard::max_events);
  CHECK(actions.back().type == key_action::kind::wheel && actions.back().value == 0);
  CHECK(input.disconnect().empty());

  const auto active = input.midi(0x92, 43, 88).front().handle;
  CHECK(input.midi(0xa2, 43, 0).front().value == 0);
  CHECK(input.tuning({}, 1.5).size() == 1);
  const auto reset = input.midi(0xb2, 121, 0);
  CHECK(reset.size() == 4 && reset.front().type == key_action::kind::clear_pressure);
  CHECK(reset.front().handle == active);
  CHECK(input.midi(0xb2, 121, 0).size() == 3);
  input.midi(0xb2, 123, 0);
  CHECK(input.midi(0xa2, 43, 90).empty());
  CHECK(input.midi(0x90, 128, 80).empty());
  CHECK(input.press({-1, 60}, 127).empty());
}

void restrike() {
  auto settings = defaults(module_kind::main);
  settings[param::restrike] = 20;
  voices bank;
  auto* old = bank.press(key(1, 48), settings, 0, rate);
  auto* other = bank.press(key(2, 60), settings, 0, rate);
  auto echo = key(3, 48);
  echo.key.rule = 7;
  auto* attack = bank.start(echo, settings, 0, rate).fresh;

  auto* fresh = bank.press(key(4, 48), settings, 100, rate);
  CHECK(old->fade.level(100) == 1);
  CHECK(old->fade.level(580) == .5);
  CHECK(old->fade.ended(1060));
  CHECK(fresh->fade.level(1060) == 1);
  CHECK(attack->fade.level(1060) == 1);
  CHECK(other->fade.level(1060) == 1);

  // another attack cannot lift the falling tail. cutting it immediately
  // starts the short fade from its current level.
  bank.press(key(5, 48), settings, 580, rate);
  CHECK(old->fade.level(580) == .5);
  old->fade.begin(580, rate);
  CHECK(old->fade.level(772) == .25);
  CHECK(old->fade.ended(964));

  auto pad = key(6, 48);
  pad.key.trigger.pad = 2;
  auto* drum = bank.start(pad, settings, 800, rate).fresh;
  bank.start(pad, settings, 820, rate);
  CHECK(drum->fade.level(2000) == 1);
}

void pad_chokes() {
  auto output = defaults(module_kind::main);
  output[param::restrike] = 30;
  voices bank;
  pad sub, cut;
  sub.settings.id = 1;
  cut.settings.id = 2;
  sub.choke = cut.choke = 1;
  cut.direction = choke_mode::send;

  node_id id = 0;
  auto play = [&](const pad& drum, frame at, node_id rule = 0, int velocity = 87) {
    auto hit = key(++id, 36);
    hit.key.trigger.velocity = velocity;
    hit.key.trigger.pad = drum.settings.id;
    hit.key.rule = rule;
    hit.drum = &drum;
    const auto started = bank.start(hit, output, at, rate);
    CHECK(started.accepted);
    return started.fresh;
  };

  // a repeat on Sub damps its own preceding attack, never the parent.
  auto* parent = play(sub, 0);
  auto* pulse = play(sub, 100, 7);
  auto* next = play(sub, 200, 7);
  CHECK(parent->fade.start == indefinite && pulse->fade.start == 200);
  auto* stop = play(cut, 300, 8);
  CHECK(parent->fade.start == 300 && next->fade.start == 300);
  CHECK(pulse->fade.start == 200 && pulse->fade.ended(584));

  // send-only strokes can overlap. a later Sub still stops itself.
  auto* second = play(cut, 400);
  auto* bass = play(sub, 401);
  play(sub, 600);
  CHECK(stop->fade.start == indefinite && second->fade.start == indefinite);
  CHECK(bass->fade.start == 600);

  bank.reset();
  cut.direction = choke_mode::both;
  play(cut, 0);
  play(sub, 0);
  CHECK(bank.size() == 2 && bank[0].fade.ended(384));
  CHECK(bank[1].fade.start == indefinite);

  bank.reset();
  sub.direction = choke_mode::receive;
  auto* first = play(cut, 0);
  auto* left = play(sub, 100);
  auto* right = play(sub, 200);
  CHECK(first->fade.start == indefinite && left->fade.start == indefinite);
  play(cut, 300);
  CHECK(first->fade.start == 300 && left->fade.start == 300 && right->fade.start == 300);

  for (const int limit : {1, 16}) {
    output[param::voices] = limit;
    for (const bool sender_first : {false, true}) {
      bank.reset();
      play(sender_first ? cut : sub, 0);
      play(sender_first ? sub : cut, 0);
      CHECK(bank.size() == 1 && bank[0].drum == &cut);
      CHECK(bank[0].fade.start == indefinite);
    }
  }

  cut.direction = choke_mode::send;
  sub.settings.base[param::cut_at] = 96;
  for (const bool sender_first : {false, true}) {
    output[param::voices] = 1;
    bank.reset();
    play(sender_first ? cut : sub, 0, 0, 48);
    play(sender_first ? sub : cut, 0, 0, 48);
    CHECK(bank.size() == 1 && bank[0].drum == &cut);

    output[param::voices] = 16;
    bank.reset();
    const auto* a = sender_first ? play(cut, 0, 0, 48) : play(sub, 0);
    const auto* b = sender_first ? play(sub, 0) : play(cut, 0, 0, 48);
    CHECK(bank.size() == 2);
    CHECK((sender_first ? a : b)->fade.level(0) == 1);
    CHECK((sender_first ? b : a)->fade.level(0) == .5);
  }

  // two touches in one ramp keep both losses and the gate. a full cut is final.
  bank.reset();
  auto* ring = play(sub, 0);
  play(cut, 100, 0, 48);
  CHECK(ring->fade.level(292) == .75);
  play(cut, 292, 7, 48);
  CHECK(ring->fade.level(292) == .75 && ring->fade.level(676) == .25);
  CHECK(ring->held(676) && !ring->fade.ended(676));
  play(cut, 700, 0, 96);
  CHECK(!ring->held(700) && ring->fade.level(700) == .25);
  play(cut, 892, 0, 12);
  CHECK(ring->fade.level(892) == .125 && ring->fade.ended(1084));
}

void held_parents() {
  auto settings = defaults(module_kind::main);
  settings[param::voices] = 2;
  settings[param::mode] = 2;
  voices bank;

  auto* core = bank.press(key(1, 45), settings, 0, rate);
  auto attack = key(1, 57);
  attack.key.rule = 7;
  auto* contact = bank.start(attack, settings, 0, rate).fresh;
  CHECK(contact && core && contact != core && core->playing.gate == indefinite);
  CHECK(core->slot == 0 && contact->slot == 0);
  CHECK(core->turn == 0 && contact->turn == 0);
  CHECK(core->seed() != contact->seed());
  CHECK(bank.inputs().size() == 1);

  bank.release_rule(7, 100);
  CHECK(contact->playing.gate == 100 && core->playing.gate == indefinite);
  CHECK(bank.start(attack, settings, 120, rate).fresh == contact);
  CHECK(bank.start(attack, settings, 140, rate).fresh == contact);
  CHECK(contact->turn == 2 && core->turn == 0);

  bank.release(1, 200);
  bank.expire(settings, 200, rate);
  CHECK(bank.inputs().empty() && core->playing.gate == 200 && contact->playing.gate == 200);

  bank.reset();
  CHECK(!bank.press(key(10, 40, 55), settings, 0, rate, false));
  CHECK(bank.size() == 0 && bank.inputs().size() == 1);
  CHECK(bank.available(64, 0) == 55);
  bank.expire(settings, 55, rate);
  CHECK(bank.inputs().empty());

  settings[param::voices] = 1;
  auto* single = bank.press(key(1, 48), settings, 100, rate);
  bank.key_sustain(1, 110);
  const auto denied = bank.start(attack, settings, 120, rate);
  CHECK(!denied.accepted && !denied.fresh);
  CHECK(single->playing.trigger.key == 48);
}

void stealing() {
  auto settings = defaults(module_kind::main);
  settings[param::voices] = 2;
  voices bank;
  auto* a = bank.press(key(1, 48), settings, 0, rate);
  auto* b = bank.press(key(2, 60, 120), settings, 100, rate);
  CHECK(bank.available(64, 100) == 20);

  CHECK(bank.press(key(3, 67), settings, 180, rate) == b);
  CHECK(&bank[0] == a && a->playing.trigger.id == 1);
  CHECK(bank.press(key(4, 36), settings, 190, rate) == a);
  CHECK(&bank[0] == b && b->playing.trigger.id == 3);

  // A pedal keeps the gate open, but the finger on key 3 has priority.
  bank.key_sustain(4, 200);
  CHECK(a->held(210));
  CHECK(bank.press(key(5, 64), settings, 220, rate) == a);
  bank.key_sustain(3, 230);
  bank.release(5, 240);
  CHECK(bank.press(key(6, 69), settings, 250, rate) == a);
  CHECK(bank[0].playing.trigger.id == 3);
}

} // namespace

void check_playing() {
  keyboard_lifetime();
  host_beats();
  host_seconds();
  timeline_boundaries();
  legato();
  tuned_legato();
  stepped_glide();
  restrike();
  pad_chokes();
  stealing();
  held_parents();
}
