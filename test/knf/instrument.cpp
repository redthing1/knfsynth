#include "block.hpp"
#include "fixture.hpp"

#include <algorithm>
#include <cmath>

using namespace knf;
using namespace knf::player;

using fixture::block;

namespace {

void envelope_slices() {
  auto amp = defaults(module_kind::amp);
  amp[param::wait] = .5;
  amp[param::a] = 2;
  amp[param::r] = 4;

  const signal::envelope early(amp, 1.);
  CHECK(early(1.) == .25);
  CHECK(early(3.) > 0 && early(3.) < .25);
  CHECK(early(5.) == 0);

  const render_time time{8000, 0, 64, 0, 64};

  // release during attack, decay or sustain. compare even a slice straddling key-up.
  for (double gate : {.25, 1., 5., 400.}) {
    const signal::envelope reference(amp, gate);
    for (double age : {0., 300., gate - .25, gate, gate + .125}) {
      part_audio audio{};
      audio.copy_count = 1;
      audio.left.dry.fill(1);
      audio.copied[0].left.fill(-.5f);
      audio.left.tap.fill(1);
      audio.stereo = true;
      audio.right.dry.fill(-.25f);
      audio.copied[0].right.fill(.5f);
      audio.right.tap.fill(-1);
      double next_amp = -1.;
      audio.apply_envelope(
          amp, time, {age == 0 ? 4u : 0u, time.frames}, frame(age * 8), gate, next_amp, .72
      );

      for (unsigned i = 0; i < time.frames; ++i) {
        const double level = reference(age + i * .125);
        CHECK(audio.left.dry[i] == float(level));
        CHECK(audio.copied[0].left[i] == float(-.5 * level));
        CHECK(audio.left.tap[i] == float(.72 * level));
        CHECK(audio.right.dry[i] == float(-.25 * level));
        CHECK(audio.copied[0].right[i] == float(.5 * level));
        CHECK(audio.right.tap[i] == float(-.72 * level));
      }
    }
  }
}

void fragmented_performance() {
  auto data = fixture::simple_patch();
  data.parts[0].sources[0].module = module_spec(module_kind::pulse, 3);
  data.parts[0].inserts.emplace_back(module_spec{module_kind::filter, 4});
  data.modulators.emplace_back(module_kind::lfo, 5);
  data.modulators.back().base[param::rate] = 6;
  auto& sweep = data.routes.emplace_back();
  sweep.settings.id = 6;
  sweep.from = 5;
  sweep.to = 4;
  sweep.port = fixture::parameter(module_kind::filter, "cut");
  sweep.settings.base[param::amount] = 24;
  const auto cutoff = sweep.port;

  auto& strength = data.routes.emplace_back();
  strength.settings.id = 7;
  strength.from = ids::pressure;
  strength.to = 3;
  strength.port = fixture::parameter(module_kind::pulse, "level");
  strength.settings.base[param::amount] = -60;

  auto play = [&](unsigned block) {
    instrument player(44100);
    player.install(program::prepare(data));
    std::array<float, 4096> audio{};
    std::array<float, 1024> right{};
    unsigned pos = 0;
    auto until = [&](unsigned frame) {
      while (pos < frame) {
        const unsigned n = std::min(block, frame - pos);
        player.render({audio.data() + pos, n}, {right.data(), n});
        pos += n;
      }
    };

    until(37);
    player.note_on({1, 55, 97});
    until(981);
    player.aftertouch(.8);
    player.pitch_bend(.45);
    until(994);
    CHECK(player.set({4, cutoff, stroke::shared, 824}));
    until(1719);
    player.note_on({2, 63, 111});
    until(2002);
    player.note_off(1);
    until(2297);
    player.note_off(2);
    until(audio.size());
    return audio;
  };

  const auto reference = play(1024);
  CHECK(std::all_of(reference.begin(), reference.begin() + 37, [](float x) { return x == 0; }));
  CHECK(std::any_of(reference.begin() + 37, reference.begin() + 50, [](float x) {
    return x != 0;
  }));
  for (unsigned block : {1, 7, 63, 127, 256, 511}) {
    const auto audio = play(block);
    for (unsigned i = 0; i < audio.size(); ++i) {
      CHECK(std::abs(audio[i] - reference[i]) < 2e-6);
    }
  }
}

void phase_across_rests() {
  auto data = fixture::simple_patch();
  data.output.base[param::voices] = 1;
  auto& layer = data.parts.front();
  layer.amp.base[param::wait] = .5;
  layer.amp.base[param::r] = 1;
  auto& m = layer.sources.front().module.base;
  m[param::restart] = unsigned(phase_mode::free);
  m[param::unison] = 3;
  m[param::detune] = 24;
  m[param::sub] = 31;

  const auto play = [&](unsigned chunk, bool rest) {
    instrument player(48000);
    player.install(program::prepare(data));
    block audio;
    auto until = [&](unsigned target) {
      while (player.inspect().now < target) {
        const unsigned n = std::min(chunk, target - unsigned(player.inspect().now));
        player.render(std::span(audio.left).first(n), std::span(audio.right).first(n));
      }
    };
    player.note_on({1, 61, 91});
    until(107);
    if (rest) {
      player.note_off(1);
      until(1477);
      CHECK(player.inspect().count == 0);
      player.install(program::prepare(data), false);
      // the layer never starts on this very short gate.
      player.note_on({2, 75, 91});
      until(1480);
      player.note_off(2);
    }
    until(3411);
    player.note_on({3, 68, 91});
    audio.render(player);
    return audio;
  };

  // Isolate the end of the stolen key by moving its replacement out
  // of range. The new oscillator must still agree with one that slept.
  layer.settings.base[param::key_high] = 64;
  const auto tail = play(128, false);
  CHECK(!tail.silent());
  CHECK(tail.left.back() == 0 && tail.right.back() == 0);
  layer.settings.base[param::key_high] = 127;
  const auto held = play(128, false);
  CHECK(!held.silent());
  for (unsigned chunk : {1, 17, 128}) {
    const auto rested = play(chunk, true);
    for (unsigned i = 0; i < held.left.size(); ++i) {
      CHECK(std::abs(held.left[i] - tail.left[i] - rested.left[i]) < 1e-6);
      CHECK(std::abs(held.right[i] - tail.right[i] - rested.right[i]) < 1e-6);
    }
  }
}

void resume_after_missed_gate() {
  auto sound = fixture::simple_patch();
  auto& part = sound.parts.front();
  part.amp.base[param::wait] = 2;
  part.amp.base[param::r] = 4;
  auto& osc = part.sources.front().module.base;
  osc[param::restart] = unsigned(phase_mode::resume);
  osc[param::unison] = 3;
  osc[param::wander] = 8;
  part.inserts.emplace_back(module_spec{module_kind::edge, 4}).module.base[param::push] = 27;

  enum class interruption { rest, missed, disabled };
  const auto attack = [&](interruption gap, bool edit = false) {
    instrument player(48000);
    player.install(program::prepare(sound));
    block audio;
    const auto release = [&](unsigned id) {
      player.note_off(id);
      for (unsigned i = 0; i < 40; ++i) {
        audio.render(player);
      }
      CHECK(!player.inspect().count);
    };

    player.note_on({1, 57, 112});
    for (unsigned i = 0; i < 30; ++i) {
      audio.render(player);
    }
    release(1);

    if (edit) {
      player.install(program::prepare(sound), false);
    }
    if (gap != interruption::rest) {
      const auto on = fixture::parameter(module_kind::osc, "on");
      if (gap == interruption::disabled) {
        CHECK(player.set({3, on, stroke::shared, 0}));
      }
      player.note_on({2, 72, 112});
      // a short key ends before the delayed part gets a chance to start.
      const unsigned frames = gap == interruption::missed ? 32 : 128;
      player.render(std::span(audio.left).first(frames), std::span(audio.right).first(frames));
      release(2);
      if (gap == interruption::disabled) {
        CHECK(player.set({3, on, stroke::shared, 1}));
      }
    }
    player.note_on({3, 57, 112});
    audio.render(player);
    CHECK(!audio.silent());
    return audio;
  };
  const auto normal = attack(interruption::rest);
  CHECK(normal == attack(interruption::missed));
  CHECK(normal == attack(interruption::disabled));
  CHECK(normal == attack(interruption::rest, true));
  CHECK(normal == attack(interruption::missed, true));
}

void restart_after_idle() {
  auto data = fixture::simple_patch();
  data.parts[0].sources[0].module.base[param::restart] = unsigned(phase_mode::free);
  data.modulators.emplace_back(module_kind::lfo, 4);
  data.modulators.back().base[param::rate] = 3.25;
  for (auto id : {node_id(4), ids::random, ids::pressure}) {
    auto& route = data.routes.emplace_back();
    route.settings.id = node_id(data.routes.size() + 4);
    route.from = id;
    route.to = 3;
    route.port = fixture::parameter(module_kind::osc, "level");
    route.settings.base[param::amount] = -14;
  }

  instrument player(48000);
  player.install(program::prepare(data));
  const auto pitch = fixture::parameter(module_kind::osc, "pitch");
  CHECK(player.set({3, pitch, stroke::shared, 5}));

  block reference, result;
  player.note_on({1, 52, 94});
  reference.render(player);
  CHECK(!reference.silent());
  for (unsigned blocks : {0, 2, 7, 19}) {
    player.pitch_bend(1.5);
    player.aftertouch(1);
    player.note_on({2, 62, 112});
    result.render(player);
    player.panic();
    CHECK(player.inspect().now > 0);
    for (unsigned i = 0; i < 2 * blocks; ++i) {
      result.render(player);
    }

    player.reset();
    CHECK(player.inspect().now == 0);
    CHECK(player.current()->find(3)->base.pitch() == 5);
    player.note_on({1, 52, 94});
    result.render(player);
    CHECK(result == reference);
  }
}

void live_changes() {
  auto data = fixture::simple_patch();
  auto& layer = data.parts.front();
  layer.inserts.emplace_back(module_spec{module_kind::filter, 4});
  data.inserts.emplace_back(module_spec{module_kind::drive, 5});
  data.inserts.emplace_back(module_spec{module_kind::echo, 15}).module.base[param::time] = 8;

  instrument edited(48000), reference(48000);
  block a, b;
  for (auto* player : {&edited, &reference}) {
    player->install(program::prepare(data));
    player->note_on({42, 55, 100});
  }

  for (unsigned i = 0; i < 20; ++i) {
    a.render(edited);
    b.render(reference);
    CHECK(a == b && !a.silent());
  }

  // rebuilding an unchanged patch must preserve every running state.
  auto old = edited.install(program::prepare(data), false);
  CHECK(old);
  old.reset();
  a.render(edited);
  b.render(reference);
  CHECK(a == b);

  edited.solo(1);
  edited.listen(3);
  a.render(edited);
  b.render(reference);
  CHECK(a != b);

  edited.listen(0);
  edited.solo(0);
  for (int i = 0; i < 4; ++i) {
    a.render(edited);
    b.render(reference);
  }
  CHECK(a == b);

  layer.inserts.front().module = module_spec(module_kind::ladder, 4);
  edited.install(program::prepare(data), false);
  a.render(edited);
  b.render(reference);
  CHECK(a.left[0] == b.left[0]);
  CHECK(a != b && !a.silent());
  CHECK(edited.inspect().current->start == 0);

  const auto level = fixture::parameter(module_kind::osc, "level");
  CHECK(edited.set({3, level, stroke::shared, 38.2}));
  CHECK(edited.current()->find(3)->base.level() == 38.2);
  CHECK(!edited.set({3, level, stroke::shared, 999}));
  CHECK(!edited.install(program::prepare({})));
  CHECK(edited.current()->find(3)->base.level() == 38.2);

  edited.panic();
  a.render(edited);
  CHECK(a.silent());
  CHECK(edited.inspect().count == 0);
}

void power_comparison() {
  auto data = fixture::simple_patch();
  auto& pad = data.pads.emplace_back();
  pad.settings.id = 4;
  pad.key = 36;
  data.parts.front().pad = 4;
  auto& link = data.routes.emplace_back();
  link.settings.id = 5;
  link.from = ids::velocity;
  link.to = 3;
  link.port = fixture::parameter(module_kind::osc, "level");
  link.settings.base[param::amount] = -45;

  instrument player(48000);
  player.install(program::prepare(data));
  CHECK(player.current());
  const auto on = fixture::parameter(module_kind::route, "on");
  const auto* route = player.current()->find(5);
  player.compare_power(5, stroke::alternate);
  CHECK(!route->values(stroke::alternate).on() && route->values(stroke::main).on());
  player.compare_power(0);
  CHECK(!route->stored(on, stroke::alternate));

  // a local switch can agree with the shared setting and still be independent.
  CHECK(player.set({5, on, stroke::alternate, 1}));
  player.compare_power(5, stroke::alternate);
  player.compare_power(5);
  CHECK(!route->base.on() && route->values(stroke::alternate).on());
  CHECK(player.set({5, on, stroke::shared, 0}));
  player.compare_power(0);
  CHECK(!route->base.on());

  player.compare_power(3);
  CHECK(!player.current()->find(3)->base.on());
  auto old = player.install(program::prepare(data), false);
  CHECK(old->find(3)->base.on());
  player.compare_power(0);
  CHECK(player.current()->find(3)->base.on());
}

void return_from_audition() {
  auto original = fixture::simple_patch();
  auto& inserts = original.parts.front().inserts;
  inserts.emplace_back(module_spec{module_kind::body, 4});
  inserts.back().module.drawing = make_drawing(mode_shape{{1., .5, .25}});
  original.inserts.emplace_back(module_spec{module_kind::drive, 5});

  auto candidate = fixture::simple_patch();
  candidate.parts.front().sources.front().module = module_spec(module_kind::noise, 6);

  instrument audition(48000), reference(48000);
  block a, b;
  for (auto* player : {&audition, &reference}) {
    player->install(program::prepare(original));
    player->note_on({42, 57, 97});
  }

  a.render(audition);
  b.render(reference);
  CHECK(a == b && !a.silent());
  auto retained = audition.install(program::prepare(candidate), false);
  reference.install(program::prepare(candidate), false);
  a.render(audition);
  b.render(reference);
  CHECK(a == b && !a.silent());

  // a restored model with no matching live node must sound like a fresh one.
  audition.install(std::move(retained), false);
  reference.install(program::prepare(original), false);
  a.render(audition);
  b.render(reference);
  CHECK(a == b && !a.silent());
}

void send_solo() {
  auto sound = fixture::simple_patch();
  sound.parts.emplace_back();
  auto& part = sound.parts.front();
  part.amp.base[param::r] = 1;
  part.sources[0].module.base[param::pan] = -28;
  part.sources.emplace_back(module_spec{module_kind::osc, 4}).module.base[param::pitch] = 7;
  part.inserts.emplace_back(module_spec{module_kind::filter, 5}).module.base[param::cut] = 390;
  part.sends = {
      {module_spec{module_kind::feed, 6}, 12},
      {module_spec{module_kind::feed, 7}, 12, 3},
      {module_spec{module_kind::feed, 8}, 12, 3, source_port::band},
      {module_spec{module_kind::feed, 9}, 12, 3, source_port::rest}
  };
  for (auto& send : part.sends) {
    send.settings.base[param::level] = 43;
  }

  auto& groups = sound.inserts.emplace_back(module_spec{module_kind::groups, 10});
  auto& muted = groups.children.emplace_back(module_spec{module_kind::lane, 11});
  muted.module.base[param::level] = 0;
  auto& lane = groups.children.emplace_back(module_spec{module_kind::lane, 12});
  lane.module.base[param::level] = 72;
  lane.children.emplace_back(module_spec{module_kind::drive, 13});
  auto& echo = sound.inserts.emplace_back(module_spec{module_kind::echo, 14}).module.base;
  echo[param::time] = 8;
  echo[param::mix] = 53;

  // another part plays directly into the same return.
  auto& other = sound.parts.back();
  other.settings.id = 15;
  other.amp.id = 16;
  other.amp.base[param::r] = 1;
  other.sources.emplace_back(module_spec{module_kind::osc, 17});
  other.output = 12;

  constexpr unsigned release = 7, rejoin = 16;
  const auto play = [](const patch& sound, node_id solo) {
    instrument player(48000);
    player.install(program::prepare(sound));
    CHECK(player.current());
    player.solo(solo);
    player.note_on({1, 55, 93});

    std::array<block, rejoin + 4> heard;
    const auto level = fixture::parameter(module_kind::feed, "level");
    for (unsigned i = 0; i < heard.size(); ++i) {
      if (i == 2) {
        for (const auto& send : sound.parts.front().sends) {
          CHECK(player.set({send.settings.id, level, stroke::shared, 81}));
        }
      }
      if (i == release) {
        player.note_off(1);
      }
      if (i == rejoin) {
        CHECK(!player.inspect().count);
        player.solo(0);
      }
      heard[i].render(player);
    }
    return heard;
  };

  const auto full = play(sound, 0);
  CHECK(!full.back().silent());
  for (auto& send : part.sends) {
    // compare with the same return fed by one wire, diverting dry to a muted lane.
    auto single = sound;
    single.parts.pop_back();
    single.parts[0].output = 11;
    single.parts[0].sends = {send};
    const auto expected = play(single, 0);
    const auto heard = play(sound, send.settings.id);
    CHECK(!expected[release - 1].silent());
    CHECK(!expected[rejoin - 1].silent());
    CHECK(std::equal(expected.begin(), expected.begin() + rejoin, heard.begin()));
    CHECK(heard.back() == full.back());

    send.settings.base[param::on] = 0;
    CHECK(play(sound, send.settings.id)[release - 1].silent());
    send.settings.base[param::on] = 1;
  }
}

void live_phrase() {
  auto data = fixture::simple_patch();
  data.inserts.emplace_back(module_spec{module_kind::echo, 15}).module.base[param::time] = 8;
  data.modulators.emplace_back(module_kind::lfo, 4).base[param::clock] = 2;
  data.modulators.emplace_back(module_kind::macro, 8).base[param::value] = 50;

  pattern start;
  start.clock.base[param::bpm] = 120;
  auto& first = start.grid.notes.emplace_back();
  first.settings.id = 5;
  first.settings.base[param::hold] = 4;
  first.holds = {{4, .75}, {8, 1}};

  instrument edited(48000), original(48000);
  block a, b;
  for (auto* player : {&edited, &original}) {
    player->install(program::prepare(data, start));
    player->loop(true);
    player->note_on({100, 37, 90});
    player->aftertouch(.7);
  }
  const auto* sound = edited.current();
  const auto match = [&] {
    a.render(edited);
    b.render(original);
    CHECK(a == b && !a.silent());
    CHECK(edited.inspect().position == original.inspect().position);
  };
  match();
  CHECK(edited.inspect().current->locks[0] == .75);

  auto next = start.grid;
  next.notes[0].holds[0].value = -.75;
  next.notes[0].holds[1].value = .25;
  CHECK(edited.exchange_phrase(next));
  CHECK(sound->find_step(5)->holds[0].value == -.75);
  match();
  CHECK(edited.inspect().current->locks[0] == .75);

  // delete the sounding step. release its storage before rendering again.
  next.notes[0].settings.id = 6;
  next.notes[0].position = 2;
  CHECK(edited.exchange_phrase(next));
  next = {};
  CHECK(edited.current() == sound && !sound->find(5));
  CHECK(edited.inspect().current->controls.held.count() == 2);
  CHECK(edited.inspect().current->locks[1] == 1);
  CHECK(edited.inspect().current->locks[0] == .75);
  const auto key = fixture::parameter(module_kind::event, "key");
  CHECK(!edited.set({5, key, stroke::shared, 70}));
  CHECK(edited.set({6, key, stroke::shared, 70}));
  std::vector<held_value> locks{{4, -.5}, {8, 0}};
  CHECK(edited.exchange_holds(6, locks));
  CHECK(locks.size() == 2 && locks[0].value == .75 && locks[1].value == 1);

  // at 120 bpm the first new strike is sample 12000.
  for (int i = 2; i < 93; ++i) {
    match();
  }
  a.render(edited);
  b.render(original);
  CHECK(std::equal(a.left.begin(), a.left.begin() + 96, b.left.begin()));
  CHECK(a != b);
  const auto* hit = edited.inspect().current;
  CHECK(hit->start == 12000 && hit->playing.trigger.id == 6);
  CHECK(hit->locks[0] == -.5 && edited.inspect().pitch == 70);
  CHECK(hit->controls.held[1] && hit->controls.values[player::input_count + 1] == 0);

  for (node_id id : {0u, 3u, ids::velocity}) {
    auto bad = start.grid;
    bad.notes[0].settings.id = id;
    CHECK(!edited.exchange_phrase(bad));
  }
  auto bad = start.grid;
  bad.notes.push_back(first);
  bad.notes.back().position = 2;
  CHECK(!edited.exchange_phrase(bad));
  bad = start.grid;
  bad.notes[0].holds[0].target = 6;
  CHECK(!edited.exchange_phrase(bad));
  bad = start.grid;
  bad.notes[0].pad = 7;
  CHECK(!edited.exchange_phrase(bad));
  CHECK(sound->find(6) && hit->controls.held[0] && hit->locks[0] == -.5);

  // a keyboard handle can have the same number as a step.
  edited.loop(false);
  edited.note_on({5, 40, 96});
  CHECK(edited.exchange_phrase(start.grid));
  CHECK(edited.inspect().current->controls.held.none());
}

void midi_performance() {
  auto data = fixture::simple_patch();
  data.output.base[param::mode] = 2;
  data.output.base[param::glide] = 0;
  pattern pattern;
  auto& step = pattern.grid.notes.emplace_back();
  step.settings.id = 4;
  step.settings.base[param::key] = 72;

  instrument player(44100);
  player.install(program::prepare(data, pattern));
  player.note_on({11, 48, 100});
  player.loop(true);
  block audio;
  audio.render(player);
  CHECK(player.inspect().pitch == 72);

  player.loop(false);
  player.pitch_bend(2);
  player.aftertouch(.75);
  audio.render(player);
  const auto state = player.inspect();
  CHECK(state.count == 1 && state.pitch == 50);
  CHECK(state.current->controls.values[ids::pressure - ids::inputs[0]] == .75);
  CHECK(!state.running && !audio.silent());
  player.note_off(11);

  for (unsigned i = 0; i < 256; ++i) {
    audio.render(player);
  }
  CHECK(player.inspect().count == 0);
}

void playing_mode_edits() {
  for (const bool rebuild : {false, true}) {
    auto data = fixture::simple_patch();
    data.output.base[param::glide] = 0;
    instrument player(48000);
    player.install(program::prepare(data));
    const auto mode = fixture::parameter(module_kind::main, "mode");
    const auto change = [&](double next) {
      if (rebuild) {
        data.output.base[param::mode] = next;
        player.install(program::prepare(data), false);
      } else {
        CHECK(player.set({data.output.id, mode, stroke::shared, next}));
      }
    };

    block audio;
    player.note_on({11, 48, 100});
    audio.render(player);
    player.note_on({12, 60, 100});
    const auto start = player.inspect().current->start;
    audio.render(player);

    // the newer attack becomes the lead. its predecessor fades only once.
    change(2);
    for (int i = 0; i < 5; ++i) {
      audio.render(player);
    }
    CHECK(player.inspect().count == 1 && player.inspect().current->start == start);
    player.note_on({13, 67, 100});
    CHECK(player.inspect().pitch == 67 && player.inspect().current->start == start);
    player.note_off(13);
    CHECK(player.inspect().pitch == 60 && player.inspect().count == 1);

    change(1);
    CHECK(player.inspect().current->playing.gate == indefinite);
    player.note_off(12);
    CHECK(player.inspect().pitch == 48);
    change(0);
    CHECK(player.inspect().current->playing.gate == indefinite);
    player.note_on({14, 60, 100});
    CHECK(player.inspect().count == 2);
    player.note_off(11);
    CHECK(player.inspect().current->playing.gate == indefinite);
  }
}

void resume_at_release() {
  auto sound = fixture::simple_patch();
  auto& part = sound.parts.front();
  auto& osc = part.sources.front().module.base;
  osc[param::restart] = unsigned(phase_mode::resume);
  osc[param::unison] = 3;
  part.amp.base[param::wait] = .5;
  auto& filter = part.inserts.emplace_back(module_spec{module_kind::edge, 4});
  filter.driver = 3;
  filter.module.base[param::fm] = 10;
  filter.module.base[param::push] = 27;

  const auto play = [&](double release, unsigned chunk) {
    part.amp.base[param::r] = release;
    instrument player(48000);
    player.install(program::prepare(sound));
    player.note_on({1, 57, 112});
    block audio;
    for (unsigned i = 0; i < 30; ++i) {
      audio.render(player);
    }
    player.note_off(1);
    audio.render(player);

    // the filter keeps ringing while its source pauses at the end of release.
    for (unsigned i = 0; i < audio.left.size();) {
      const unsigned n = std::min(chunk, unsigned(audio.left.size()) - i);
      player.render(std::span(audio.left).subspan(i, n), std::span(audio.right).subspan(i, n));
      i += n;
    }
    const unsigned sounding = 3840 - 24 + unsigned(std::ceil(48 * release));
    const auto& source = player.current()->parts().front().sources.front().voices;
    const auto clock = source.clock(0, module_kind::osc);
    CHECK(std::abs(std::remainder(clock.phase - sounding * 220. / 48000, 1.)) < 1e-10);
    return audio;
  };

  // close just before, on or just after a control boundary.
  for (double release : {3.99, 4., 4.01}) {
    const auto whole = play(release, 128);
    for (unsigned chunk : {1, 17}) {
      const auto split = play(release, chunk);
      for (unsigned i = 0; i < whole.left.size(); ++i) {
        CHECK(std::abs(whole.left[i] - split.left[i]) < 1e-7);
        CHECK(std::abs(whole.right[i] - split.right[i]) < 1e-7);
      }
    }
  }
}

void delayed_attacks() {
  auto data = fixture::simple_patch();
  auto& layer = data.parts[0];
  layer.amp.base[param::wait] = 16;
  layer.amp.base[param::r] = 1800;
  auto& body = layer.inserts.emplace_back(module_spec{module_kind::body, 4}).module;
  body.drawing = make_drawing(mode_shape{{1, .6, .3}});
  body.base[param::decay] = 1200;

  instrument player(8000);
  block audio;
  const auto tap = [&] {
    player.install(program::prepare(data));
    player.note_on({11, 60, 90});
    audio.render(player);
    CHECK(audio.silent() && player.inspect().count == 1);
    player.note_off(11);
    audio.render(player);
  };

  // the first sample of the attack coincides with key-up. neither the
  // release nor the resonator has ever received a nonzero sample.
  tap();
  CHECK(audio.silent() && player.inspect().count == 0);

  layer.amp.base[param::length] = 35;
  tap();
  CHECK(!audio.silent());

  layer.amp.base[param::length] = 0;
  layer.amp.base[param::gate] = 1;
  tap();
  CHECK(audio.silent() && player.inspect().count == 1);
  audio.render(player);
  CHECK(!audio.silent());

  // a known future key-up must leave time to edit the onset.
  layer.amp.base[param::gate] = 0;
  layer.amp.base[param::wait] = 154;
  pattern sequence;
  auto& event = sequence.grid.notes.emplace_back();
  event.settings.id = 7;
  player.install(program::prepare(data, sequence));
  player.loop(true);
  audio.render(player);
  const auto wait = fixture::parameter(module_kind::amp, "wait");
  CHECK(player.set({layer.amp.id, wait, stroke::shared, 0}));
  audio.render(player);
  CHECK(!audio.silent());
  player.loop(false);

  // a moving onset can still expose the release.
  layer.amp.base[param::wait] = 16;
  auto& link = data.routes.emplace_back();
  link.settings.id = 5;
  link.from = ids::pressure;
  link.to = layer.amp.id;
  link.port = wait;
  link.settings.base[param::amount] = -16;
  tap();
  player.aftertouch(1);
  audio.render(player);
  CHECK(!audio.silent());
}

void silent_motion() {
  auto data = fixture::simple_patch();
  data.parts[0].amp.base[param::wait] = 32;
  data.modulators.emplace_back(module_kind::env, 4);
  auto& link = data.routes.emplace_back();
  link.settings.id = 5;
  link.from = ids::velocity;
  link.via = 4;
  link.to = ids::main;
  link.port = fixture::parameter(module_kind::main, "level");
  link.settings.base[param::amount] = -24;

  instrument player(8000);
  player.install(program::prepare(data));
  block audio;
  player.note_on({11, 60, 90});
  audio.render(player);
  player.note_off(11);
  audio.render(player);
  audio.render(player);
  const auto* key = player.inspect().current;
  CHECK(audio.silent() && key && key->active.none());

  // peak only follows sounding voices. there is no reason to keep this clock.
  const auto follow = fixture::parameter(module_kind::route, "follow");
  CHECK(player.set({5, follow, stroke::shared, 2}));
  audio.render(player);
  CHECK(player.inspect().count == 0);
}

void amp_position() {
  auto data = fixture::simple_patch();
  auto& layer = data.parts[0];
  auto& hit = layer.sources[0].module;
  hit = module_spec(module_kind::contact, 3);
  hit.drawing = make_drawing(contact_pattern{{{.decay = .5}}});
  layer.amp.base[param::wait] = .5;
  layer.amp.base[param::a] = .1;
  layer.amp.base[param::s] = 100;
  layer.amp.base[param::r] = 2;
  auto& filter = layer.inserts.emplace_back(module_spec{module_kind::sweep, 4}).module;
  filter.base[param::cut] = 1000;
  filter.base[param::q] = 100;

  // one brief contact excites both filters. only the one inside the
  // envelope can sustain a held key after the input has gone silent.
  instrument after(48000), before(48000);
  after.install(program::prepare(data));
  layer.pre_amp = 1;
  before.install(program::prepare(data));
  block a, b;
  after.note_on({11, 60, 100});
  before.note_on({11, 60, 100});
  for (unsigned i = 0; i < 32; ++i) {
    a.render(after);
    b.render(before);
    if (!i) {
      CHECK(!a.silent() && !b.silent());
      CHECK(std::all_of(b.left.begin(), b.left.begin() + 24, [](float x) { return x == 0; }));
    }
  }
  CHECK(a.silent() && !b.silent());

  // moving the live ring across the envelope keeps the excited circuit.
  const auto move = [&](unsigned count) {
    layer.pre_amp = count;
    before.install(program::prepare(data), false);
    b.render(before);
  };
  move(0);
  CHECK(!b.silent());
  move(1);
  CHECK(!b.silent());
  before.note_off(11);
  b.render(before);
  CHECK(!b.silent());
  b.render(before);
  CHECK(b.silent());

  // exposing a processor after the release must not restart its old ring.
  move(0);
  CHECK(b.silent());
}

std::array<block, 4> audition(const patch& data, node_id probe) {
  auto ready = program::prepare(data);
  CHECK(ready);
  instrument player(48000);
  player.install(std::move(ready));
  player.listen(probe);
  player.note_on({11, 60, 100});
  std::array<block, 4> sound;
  for (auto& frame : sound) {
    frame.render(player);
  }
  CHECK(!sound.front().silent());
  return sound;
}

void amp_branches() {
  auto data = fixture::simple_patch();
  auto& layer = data.parts[0];
  layer.amp.base[param::wait] = .5;
  layer.pre_amp = 1;
  for (auto id : {4u, 5u}) {
    auto& filter = layer.inserts.emplace_back(module_spec{module_kind::filter, id});
    filter.driver = 3;
    filter.module.base[param::fm] = 10;
  }

  // both filters read the processed source. its own tap stays dry, even
  // though the first filter is before the envelope and the second after it.
  const auto plain = data;
  layer.sources[0].mod_fx.emplace_back(module_spec{module_kind::drive, 11});
  CHECK(audition(data, 3) == audition(plain, 3));
  CHECK(audition(data, 11) != audition(plain, 3));
  CHECK(audition(data, 4) != audition(plain, 4));

  // the pre-amp filter takes raw audio, the post-amp filter takes drive.
  const auto driven = audition(data, 5);
  layer.inserts[0].mod_tap = 0;
  CHECK(audition(data, 4) == audition(plain, 4));
  CHECK(audition(data, 5) != audition(plain, 5));
  auto prepared = program::prepare(data);
  CHECK(prepared && prepared->parts()[0].taps == 2);

  // a named stage and the end currently coincide. only one copy is needed.
  layer.inserts[0].mod_tap = 11;
  CHECK(audition(data, 5) == driven);
  prepared = program::prepare(data);
  CHECK(prepared && prepared->parts()[0].taps == 1);

  // grouping the source and nesting the first filter in a parallel path
  // must leave both the output and each side's delayed FM clock intact.
  const auto direct = data;
  auto& chain = layer.inserts;
  insert_stage groups(module_spec{module_kind::groups, 6});
  groups.children.emplace_back(module_spec{module_kind::lane, 7});
  layer.sources[0].output = 7;
  insert_stage split(module_spec{module_kind::parallel, 8});
  auto& path = split.children.emplace_back(module_spec{module_kind::lane, 9});
  path.children.push_back(std::move(chain.front()));
  split.children.emplace_back(module_spec{module_kind::lane, 10}).module.base[param::on] = 0;
  chain.front() = std::move(split);
  chain.insert(chain.begin(), std::move(groups));
  for (auto tap : {0u, 4u, 5u}) {
    CHECK(audition(data, tap) == audition(direct, tap));
  }
  layer.pre_amp = 2;
  CHECK(program::prepare(data));
  layer.pre_amp = 3;
  CHECK(!program::prepare(data));
}

void audio_inputs() {
  using oscillator_input::mode;
  auto sound = fixture::simple_patch();
  auto& part = sound.parts.front();
  auto& source = part.sources.emplace_back(module_spec{module_kind::noise, 4});
  source.module.base[param::level] = 0;
  const auto plain = audition(sound, 3);

  // A parked oscillator's old PM wire must not wake up on the noise model.
  source.variants = {module_kind::osc};
  auto& wire = part.wires.emplace_back(module_spec(module_kind::wire, 5), 4, 3);
  CHECK(audition(sound, 3) == plain);
  wire.audio_only = true;
  const auto input = fixture::parameter(module_kind::wire, "link");
  for (auto link : {mode::phase, mode::frequency, mode::ring}) {
    wire.settings.base[param::link] = unsigned(link);
    const auto driven = audition(sound, 3);
    CHECK(driven != plain);
    source.module.base[param::level] = 100;
    CHECK(audition(sound, 3) == driven);
    source.module.base[param::level] = 0;
  }

  auto ready = program::prepare(sound);
  CHECK(ready);
  for (auto link : {mode::sync, mode::indexed}) {
    wire.settings.base[param::link] = unsigned(link);
    CHECK(!program::prepare(sound));
    CHECK(ready->set({5, input, stroke::shared, double(link)}) == edit_result::rejected);
  }
}

void modulation_taps() {
  auto sound = fixture::simple_patch();
  auto& part = sound.parts.front();
  part.sources[0].module.base[param::ratio] = 1.7;
  for (auto id : {6u, 7u, 8u}) {
    part.sources.emplace_back(module_spec{module_kind::osc, id});
  }

  auto& chain = part.sources[0].mod_fx;
  chain.emplace_back(module_spec{module_kind::drive, 4});
  chain.emplace_back(module_spec{module_kind::filter, 5}).module.base[param::cut] = 380;
  part.wires = {
      {module_spec(module_kind::wire, 9), 3, 6},
      {module_spec(module_kind::wire, 10), 3, 7, 0},
      {module_spec(module_kind::wire, 11), 3, 8, 4}
  };

  // compare each simultaneous feed with a physically shorter chain.
  auto reference = sound;
  auto& layer = reference.parts.front();
  for (auto& wire : layer.wires) {
    wire.mod_tap.reset();
  }
  CHECK(audition(sound, 6) == audition(reference, 6));
  CHECK(audition(sound, 8) != audition(reference, 8));
  layer.sources[0].mod_fx.pop_back();
  CHECK(audition(sound, 8) == audition(reference, 8));
  CHECK(audition(sound, 7) != audition(reference, 7));
  layer.sources[0].mod_fx.clear();
  CHECK(audition(sound, 7) == audition(reference, 7));
  CHECK(audition(sound, 3) == audition(reference, 3));

  // moving the drive after the filter moves its named outlet with it.
  std::swap(chain[0], chain[1]);
  part.wires[0].mod_tap = 0;
  const auto stage = audition(sound, 8);
  const auto headphones = audition(sound, 4);
  part.wires[2].mod_tap.reset();
  CHECK(audition(sound, 8) == stage);

  // sync takes the original clock. the last processor remains available
  // to headphones even when every connection takes the raw signal.
  part.wires[2].settings.base[param::link] = unsigned(oscillator_input::mode::sync);
  const auto sync = audition(sound, 8);
  part.wires[2].mod_tap = 0;
  CHECK(audition(sound, 8) == sync);
  CHECK(audition(sound, 4) == headphones);

  part.sources[1].mod_fx.emplace_back(module_spec{module_kind::drive, 12});
  part.wires[2].mod_tap = 12;
  CHECK(!program::prepare(sound));
  part.wires[2].to = 0;
  CHECK(!program::prepare(sound));
  part.wires[2].mod_tap = 5;
  CHECK(program::prepare(sound));

  auto& filter = part.inserts.emplace_back(module_spec{module_kind::filter, 13});
  filter.mod_tap = 0;
  CHECK(!program::prepare(sound));
  filter.driver = 3;
  filter.mod_tap = 12;
  CHECK(!program::prepare(sound));
  filter.mod_tap = 4;
  CHECK(program::prepare(sound));
}

void modulation_width() {
  auto data = fixture::simple_patch();
  auto& layer = data.parts[0];
  auto& driver = layer.sources.emplace_back(module_spec{module_kind::osc, 4});
  driver.module.base[param::level] = 0;
  driver.module.base[param::pan] = 100;
  driver.mod_fx.emplace_back(module_spec{module_kind::drive, 5});
  layer.wires.push_back({module_spec(module_kind::wire, 6), 4, 3});

  // a panned, inaudible driver opens both channels in the part. moving
  // its mono processor onto the carrier must keep the sound centred.
  instrument player(48000);
  player.install(program::prepare(data));
  player.note_on({1, 60, 105});
  block audio;
  audio.render(player);
  for (unsigned i = 0; i < 3; ++i) {
    layer.inserts.swap(driver.mod_fx);
    player.install(program::prepare(data), false);
    audio.render(player);
    CHECK(!audio.silent() && audio.left == audio.right);
  }
}

void amp_tap() {
  auto data = fixture::simple_patch();
  auto& layer = data.parts[0];
  layer.sources[0].module.base[param::pan] = -31;
  layer.amp.base[param::wait] = .5;
  layer.amp.base[param::r] = 1;
  layer.inserts.emplace_back(module_spec{module_kind::drive, 4});
  layer.pre_amp = 1;

  const auto play = [&](node_id id, unsigned outlet = 0) {
    instrument player(48000);
    player.install(program::prepare(data));
    player.listen(id, outlet);
    std::array<block, 3> sound;
    player.note_on({11, 60, 100});
    sound[0].render(player);
    player.note_off(11);
    sound[1].render(player);
    sound[2].render(player);
    return sound;
  };

  const auto reference = play(0);
  auto& filter = layer.inserts.emplace_back(module_spec{module_kind::sweep, 5}).module;
  filter.base[param::q] = 100;
  const auto tap = play(layer.amp.id);
  CHECK(tap == reference && !tap.front().silent());
  CHECK(tap.back().silent() && !play(0).back().silent());
  CHECK(play(layer.amp.id, limits::input_tap) == tap);
  CHECK(play(layer.amp.id, 1).front().silent());
}

void wet_tap(module_kind kind) {
  auto data = fixture::simple_patch();
  data.parts[0].amp.base[param::r] = 1;
  data.parts[0].sources[0].module.base[param::pan] = -31;
  auto& fx = data.inserts.emplace_back(module_spec{kind, 4}).module.base;
  fx[param::time] = 6;
  if (kind == module_kind::echo) {
    fx[param::level] = -9;
  } else if (kind == module_kind::chorus) {
    fx[param::feedback] = 60;
  } else {
    fx[param::width] = 23;
  }

  const auto play = [&](double mix, bool on, monitor tap = {}, unsigned start = 0) {
    auto& settings = data.inserts.front().module.base;
    settings[param::mix] = mix;
    settings[param::on] = on;
    instrument player(48000);
    player.install(program::prepare(data));
    player.note_on({11, 60, 100});

    std::array<block, 20> sound;
    for (unsigned i = 0; i < sound.size(); ++i) {
      if (i == start) {
        player.listen(tap.probe, tap.outlet);
      }
      if (i == 1) {
        player.note_off(11);
      }
      sound[i].render(player);
    }
    return sound;
  };

  const auto dry = play(0, true);
  const auto wet = play(100, true);
  CHECK(!dry.front().silent() && dry.back().silent());
  CHECK(wet.front().silent() && !wet.back().silent());

  // both outlets must precede the next insert, even through bypass.
  data.inserts.emplace_back(module_spec{module_kind::drive, 5});
  const monitor output{4}, isolated{4, 1};
  CHECK(play(0, true, output) == dry);
  CHECK(play(100, true, output) == wet);
  CHECK(play(0, true, isolated) == wet);
  CHECK(play(100, true, isolated) == wet);
  CHECK(play(100, false, output) == dry);
  CHECK(play(0, false, isolated) == wet);

  // joining a running tail at zero mix must reveal the original strike.
  // allow two blocks for the monitor crossfade.
  const auto late = play(0, true, isolated, 4);
  CHECK(std::equal(wet.begin() + 6, wet.end(), late.begin() + 6));
}

void wet_release(module_kind kind) {
  auto data = fixture::simple_patch();
  auto& fx = data.inserts.emplace_back(module_spec{kind, 4}).module.base;
  fx[param::time] = 6;
  fx[param::mix] = 100;
  fx[param::on] = 0;
  // the second effect will expose any change to the bus during audition.
  auto& delay = data.inserts.emplace_back(module_spec{module_kind::echo, 5}).module.base;
  delay[param::time] = 28;
  delay[param::mix] = 100;

  instrument audition(48000), reference(48000);
  for (auto* player : {&audition, &reference}) {
    player->install(program::prepare(data));
    player->note_on({11, 60, 100});
  }
  audition.listen(4, 1);
  block a, b;
  for (unsigned i = 0; i < 40; ++i) {
    if (i == 8) {
      audition.listen(0);
    }
    if (i == 12) {
      // once released, a bypassed preview must leave no history behind.
      for (auto* player : {&audition, &reference}) {
        CHECK(player->set({4, fixture::parameter(kind, "on"), stroke::shared, 1}));
      }
    }
    a.render(audition);
    b.render(reference);
    if (i >= 10) {
      CHECK(a == b);
    }
  }
}

void moving_tail() {
  auto data = fixture::simple_patch();
  auto& answer = data.parts.emplace_back();
  answer.settings.id = 5;
  answer.amp.id = 6;
  answer.amp.base[param::wait] = 32;
  answer.sources.push_back({module_spec(module_kind::osc, 7)});

  auto& hit = data.parts[0];
  auto& body = hit.inserts.emplace_back(module_spec{module_kind::body, 4}).module;
  body.drawing = make_drawing(mode_shape{{1, .6, .3}});

  instrument player(8000);
  player.install(program::prepare(data));
  block audio;
  player.note_on({11, 60, 90});
  audio.render(player);
  player.note_off(11);
  audio.render(player);
  CHECK(!audio.silent());
  const auto wait = fixture::parameter(module_kind::amp, "wait");
  CHECK(player.set({answer.amp.id, wait, stroke::shared, 0}));
  audio.render(player);
  const auto* missed = player.inspect().current;
  CHECK(missed && !missed->active[1]);

  // the answer missed its attack, but a moved processor still has history.
  hit.inserts.swap(answer.inserts);
  hit.settings.base[param::on] = 0;
  player.install(program::prepare(data), false);
  audio.render(player);
  const auto* moved = player.inspect().current;
  CHECK(moved && moved->active[1] && !audio.silent());
}

void ringing_decay(module_kind kind) {
  auto data = fixture::simple_patch();
  auto& layer = data.parts[0];
  layer.amp.base[param::s] = 0;
  layer.amp.base[param::a] = .5;
  layer.amp.base[param::d] = 10;
  auto& body = layer.inserts.emplace_back(module_spec{kind, 4}).module;
  if (kind == module_kind::body) {
    body.drawing = make_drawing(mode_shape{{1, .8, .6, .4, .2, .1, .04, .02}});
  }
  body.base[param::decay] = 70;
  auto& link = data.routes.emplace_back();
  link.settings.id = 5;
  link.from = ids::velocity;
  link.to = body.id;
  link.port = fixture::parameter(body.kind(), "decay");
  link.settings.base[param::amount] = 700;

  instrument player(48000);
  player.install(program::prepare(data));
  player.note_on({11, 48, 127});
  block audio;
  for (unsigned i = 0; i < 60; ++i) {
    audio.render(player);
  }
  CHECK(player.inspect().count == 1 && !audio.silent());
  for (unsigned i = 0; i < 300; ++i) {
    audio.render(player);
  }
  CHECK(player.inspect().count == 0);

  if (kind != module_kind::body) {
    return;
  }
  data.routes.clear();
  mode_shape modes;
  modes.levels[1] = 1;
  modes.lengths[1] = 4;
  body.base[param::damp] = 0;
  body.drawing = make_drawing(modes);
  player.install(program::prepare(data));
  player.note_on({12, 60, 100});
  for (unsigned i = 0; i < 60; ++i) {
    audio.render(player);
  }
  CHECK(player.inspect().count == 1 && !audio.silent());
  for (unsigned i = 0; i < 90; ++i) {
    audio.render(player);
  }
  CHECK(player.inspect().count == 0);
}

void pad_keys() {
  auto data = fixture::simple_patch();
  auto& pad = data.pads.emplace_back();
  pad.settings.id = 4;
  pad.key = 36;
  pad.settings.base[param::note] = 50;
  auto& layer = data.parts[0];
  layer.pad = 4;
  layer.amp.base[param::stack_pan] = 100;
  layer.settings.enable_strokes();
  const auto count = fixture::parameter(module_kind::part, "stack");
  CHECK(layer.settings.set(count, stroke::alternate, 4));

  instrument player(96000);
  player.install(program::prepare(data));
  player.note_on({3, 37, 120});
  CHECK(player.inspect().count == 0);
  player.note_on({4, 36, 37});
  CHECK(player.inspect().current->scope == stroke::alternate);
  player.note_on({5, 36, 127});
  const auto latest = player.inspect();
  CHECK(latest.pitch == 50 && latest.current->scope == stroke::main);

  // only the softer stroke owns a fourth member.
  player.listen(1, 4);
  block audio;
  audio.render(player);
  CHECK(!audio.silent());
  CHECK(std::ranges::all_of(audio.left, [](float x) { return x == 0; }));
}

void pad_phrase() {
  auto sound = fixture::simple_patch();
  auto& pad = sound.pads.emplace_back();
  pad.settings.id = 4;
  pad.key = 36;
  pad.settings.base[param::note] = 60;
  sound.parts.front().pad = 4;
  pattern sequence;
  auto& hit = sequence.grid.notes.emplace_back();
  hit.settings.id = 5;
  hit.pad = 4;
  hit.alternate = true;
  hit.settings.base[param::key] = pad.key;
  hit.settings.base[param::pitch] = -2;
  hit.settings.base[param::v] = 100;

  struct listener : note_listener {
    note last;

    void struck(const note& hit, node_id) noexcept override {
      last = hit;
    }
  } heard;

  const auto pitch = fixture::parameter(module_kind::event, "pitch");
  const auto root = fixture::parameter(module_kind::pad, "note");
  instrument loop(48000, &heard), preview(48000), keyboard(48000);
  loop.install(program::prepare(sound, sequence));
  preview.install(program::prepare(sound, sequence));
  CHECK(loop.current() && preview.current());
  loop.loop(true);
  preview.note_on(
      {.id = 7, .key = pad.key, .velocity = 100, .pad = 4, .alternate = true, .preview = 5}
  );
  block a, b;
  a.render(loop);
  b.render(preview);
  CHECK(a == b && !a.silent());
  CHECK(heard.last.pad == 4 && heard.last.key == 58 && heard.last.alternate);
  CHECK(loop.inspect().pitch == 58 && preview.inspect().pitch == 58);
  CHECK(loop.inspect().current->scope == stroke::alternate);

  // A sounding note owns its interval, but the root remains a live control.
  CHECK(!loop.set({5, pitch, stroke::shared, -1.5}));
  CHECK(!loop.set({5, pitch, stroke::shared, 25}));
  CHECK(loop.set({5, pitch, stroke::shared, 7}));
  CHECK(loop.inspect().pitch == 58);
  CHECK(loop.set({4, root, stroke::shared, 62}));
  CHECK(loop.inspect().pitch == 60);
  loop.note_on({.id = 10, .key = pad.key, .preview = 5});
  CHECK(loop.inspect().pitch == 69);
  loop.note_on({11, pad.key, 100});
  CHECK(loop.inspect().pitch == 62 && loop.inspect().current->scope == stroke::main);

  CHECK(loop.set({4, root, stroke::shared, 12}));
  CHECK(loop.set({5, pitch, stroke::shared, -24}));
  loop.note_on({.id = 12, .key = pad.key, .preview = 5});
  CHECK(heard.last.key == 0 && loop.inspect().pitch == 0);
  // Moving back into range must recover the written two-octave interval.
  CHECK(loop.set({4, root, stroke::shared, 36}));
  CHECK(loop.inspect().pitch == 12);
  CHECK(loop.set({4, root, stroke::shared, 108}));
  CHECK(loop.set({5, pitch, stroke::shared, 24}));
  loop.note_on({.id = 13, .key = pad.key, .preview = 5});
  CHECK(heard.last.key == 127 && loop.inspect().pitch == 127);
  CHECK(loop.set({4, root, stroke::shared, 60}));
  CHECK(loop.inspect().pitch == 84);

  // An unpitched strike at the destination sounds identical, including its alternate.
  pad.settings.base[param::note] = 58;
  keyboard.install(program::prepare(sound));
  keyboard.note_on({12, 36, 100, 4, true});
  a.render(keyboard);
  CHECK(a == b);

  hit.pad = 0;
  CHECK(!program::validate(fixture::simple_patch(), sequence));
  hit.settings.base[param::pitch] = 0;
  CHECK(keyboard.install(program::prepare(fixture::simple_patch(), sequence)));
  CHECK(!keyboard.set({5, pitch, stroke::shared, 7}));
}

void pad_motion() {
  auto sound = fixture::simple_patch();
  auto& pad = sound.pads.emplace_back();
  pad.settings.id = 4;
  pad.settings.base[param::note] = 60;
  pad.key = 36;
  sound.parts.front().pad = 4;
  sound.modulators.emplace_back(module_kind::macro, 6).base[param::value] = 0;
  auto& link = sound.routes.emplace_back();
  link.settings.id = 7;
  link.from = 6;
  link.to = 4;
  link.port = fixture::parameter(module_kind::pad, "note");
  link.settings.base[param::amount] = 7;
  pattern sequence;
  auto& hit = sequence.grid.notes.emplace_back();
  hit.settings.id = 5;
  hit.pad = 4;
  hit.settings.base[param::pitch] = -2;
  hit.holds = {{6, .5}};
  instrument player(48000);
  player.install(program::prepare(sound, sequence));
  CHECK(player.current());
  player.loop(true);
  block audio;
  audio.render(player);
  CHECK(!audio.silent() && player.inspect().pitch == 61.5);
  // The Key input hears the written note before its own modulation.
  const auto& frame = player.inspect().current->controls;
  CHECK(frame.values[ids::key - ids::inputs[0]] == (58. - 24) / 72.);
  player.note_on({9, 36, 85});
  audio.render(player);
  CHECK(player.inspect().pitch == 60);
  player.key_tuning(9, -.25);
  player.pitch_bend(1);
  CHECK(player.set({6, fixture::parameter(module_kind::macro, "value"), stroke::shared, 100}));
  audio.render(player);
  CHECK(player.inspect().pitch == 67.75);

  pad.settings.base[param::note] = 12;
  hit.settings.base[param::pitch] = -24;
  link.settings.base[param::amount] = 36;
  instrument low(48000);
  low.install(program::prepare(sound, sequence));
  low.loop(true);
  audio.render(low);
  CHECK(low.inspect().pitch == 6);
}

} // namespace

void check_instrument() {
  envelope_slices();
  fragmented_performance();
  restart_after_idle();
  phase_across_rests();
  resume_after_missed_gate();
  live_changes();
  power_comparison();
  return_from_audition();
  send_solo();
  live_phrase();
  midi_performance();
  playing_mode_edits();
  pad_keys();
  pad_phrase();
  pad_motion();
  delayed_attacks();
  resume_at_release();
  silent_motion();
  amp_position();
  amp_branches();
  audio_inputs();
  modulation_taps();
  modulation_width();
  amp_tap();
  for (auto kind : {module_kind::echo, module_kind::chorus, module_kind::room}) {
    wet_tap(kind);
    wet_release(kind);
  }
  moving_tail();
  ringing_decay(module_kind::body);
  ringing_decay(module_kind::string);
}
