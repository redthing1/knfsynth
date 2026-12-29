#include "fixture.hpp"
#include "knf/player/instrument.hpp"

using namespace knf;
using namespace knf::player;

namespace {

void timing() {
  auto m = defaults(module_kind::follower);
  m[param::a] = 5;
  m[param::r] = 20;
  m[param::sense] = 0;
  for (unsigned rate : {8000u, 48000u, 192000u}) {
    dsp::follower detector;
    detector.tune(m, rate);
    const auto hold = [&](double input, unsigned ms) {
      double value = 0;
      for (unsigned i = 0; i < rate * ms / 1000; ++i) {
        value = detector.step(input);
      }
      return value;
    };
    CHECK(std::abs(hold(.5, 5) - .45) < 1e-10);
    CHECK(std::abs(hold(0, 20) - .045) < 1e-10);
    CHECK(hold(2, 10) == 1);
  }
}

void transient() {
  for (unsigned rate : {8000u, 48000u, 192000u}) {
    auto m = defaults(module_kind::follower);
    m[param::type] = 1;
    m[param::window] = 20;
    m[param::r] = 12;
    m[param::sense] = 0;
    dsp::follower detector;
    detector.tune(m, rate);
    const auto hold = [&](double input, unsigned ms) {
      double value = 0;
      for (unsigned i = 0; i < rate * ms / 1000; ++i) {
        value = detector.step(input);
      }
      return value;
    };
    CHECK(hold(.25, 1) > .21);
    CHECK(std::abs(hold(.25, 19) - .025) < 1e-9);
    CHECK(hold(.25, 220) == 0);
    CHECK(hold(.1, 12) == 0);
    CHECK(hold(2, 1) == 1);
    CHECK(hold(0, 180) == 0);
    CHECK(detector.silent());

    // Listening for transients halfway through a steady note must not retrigger it.
    m[param::type] = 0;
    detector.tune(m, rate);
    CHECK(hold(1.2, 100) == 1);
    m[param::type] = 1;
    detector.tune(m, rate);
    CHECK(hold(1.2, 1) == 0);
    CHECK(hold(1.7, 1) > .43);
  }
}

patch listening() {
  auto sound = fixture::simple_patch();
  sound.modulators.emplace_back(module_kind::follower, 4);
  sound.listeners.push_back({4, 1});
  return sound;
}

void bindings() {
  auto sound = listening();
  sound.modulators.emplace_back(module_kind::macro, 5);
  sound.listeners.push_back({4, 1});
  CHECK(!program::prepare(sound));
  sound.listeners = {{4, 2}};
  CHECK(!program::prepare(sound));
  sound.listeners = {{5, 1}};
  CHECK(!program::prepare(sound));
  sound.listeners.clear();
  CHECK(program::prepare(sound));
}

double value(const instrument& player, unsigned slot = 0) {
  const auto* note = player.inspect().current;
  CHECK(note);
  return note->controls.values[input_count + slot];
}

void stereo_sum() {
  // the part is the entire dry mix. keep the master below its soft rails
  // so the output samples also give an independent detector reference.
  auto sound = listening();
  auto& part = sound.parts.front();
  part.amp.base[param::pan] = 100;
  part.amp.base[param::level] = -18;
  part.inserts.emplace_back(module_spec(module_kind::filter, 5));
  sound.output.base[param::level] = 0;
  sound.modulators.front().base[param::sense] = 0;
  sound.modulators.emplace_back(module_kind::follower, 6);
  sound.listeners.push_back({6, 1});

  instrument player(48000);
  player.install(program::prepare(sound));
  player.note_on({10, 56, 110});
  player.note_on({11, 67, 96});
  dsp::follower detector;
  detector.tune(sound.modulators.front().base, 48000);
  dsp::sample_block left, right;
  double previous = 0;
  for (unsigned i = 0; i < 18; ++i) {
    if (i == 4) {
      player.note_off(11, true);
    }
    player.render(left, right);
    CHECK(std::abs(value(player) - previous) < 1e-7);
    CHECK(std::abs(value(player, 1) - previous * signal::gain(6)) < 1e-7);
    previous = 0;
    for (float sample : right) {
      previous = std::max(previous, detector.step(std::abs(sample)));
    }
  }
  CHECK(previous > .01);
}

void feedback() {
  auto sound = listening();
  sound.modulators.emplace_back(module_kind::macro, 5);
  auto& route = sound.routes.emplace_back();
  route.settings.id = 6;
  route.from = 4;
  route.to = 2;
  route.port = fixture::parameter(module_kind::amp, "level");
  route.settings.base[param::amount] = -18;

  const auto play = [&](unsigned block, bool reorder) {
    instrument player(44100);
    auto patch = sound;
    player.install(program::prepare(patch));
    std::array<float, 2048> left{}, right{};
    unsigned now = 0;
    const auto until = [&](unsigned end) {
      while (now < end) {
        const unsigned frames = std::min(block, end - now);
        player.render(
            std::span(left).subspan(now, frames), std::span(right).subspan(now, frames)
        );
        now += frames;
      }
    };

    player.note_on({1, 60, 120});
    until(37);
    CHECK(value(player) == 0);
    // this onset ends an interval early. both voices must see its peak.
    player.note_on({2, 53, 95});
    until(110);
    CHECK(value(player) > 0);
    if (reorder) {
      std::swap(patch.modulators[0], patch.modulators[1]);
      player.install(program::prepare(patch), false);
    }
    until(441);
    player.note_off(1, true);
    until(653);
    CHECK(
        player.set({4, fixture::parameter(module_kind::follower, "sense"), stroke::shared, -18})
    );
    until(left.size());
    return left;
  };
  const auto reference = play(256, false);
  CHECK(play(7, true) == reference);
  route.settings.base[param::amount] = 0;
  CHECK(play(256, false) != reference);
}

void muted_return() {
  auto sound = listening();
  sound.modulators.emplace_back(module_kind::follower, 5).base[param::on] = 0;
  sound.listeners.push_back({5, 1});
  const auto run = [&] {
    instrument player(48000);
    player.install(program::prepare(sound));
    player.note_on({1, 48, 120});
    dsp::sample_block left, right;
    player.render(left, right);
    player.render(left, right);
    CHECK(value(player) > 0 && value(player, 1) == 0);
    if (!sound.inserts.empty()) {
      CHECK(std::ranges::all_of(left, [](float x) { return x == 0; }));
      CHECK(std::ranges::all_of(right, [](float x) { return x == 0; }));
    }
    return value(player);
  };
  const double direct = run();

  // the only path to the master is a silent return. the detector must
  // still hear the part at its original level, before the shared filter.
  sound.parts.front().output = 7;
  auto& groups = sound.inserts.emplace_back(module_spec(module_kind::groups, 6));
  auto& lane = groups.children.emplace_back(module_spec(module_kind::lane, 7));
  lane.module.base[param::level] = 0;
  lane.children.emplace_back(module_spec(module_kind::rise, 8));
  CHECK(run() == direct);
}

} // namespace

void check_follower() {
  timing();
  transient();
  bindings();
  stereo_sum();
  feedback();
  muted_return();
}
