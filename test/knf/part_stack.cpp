#include "block.hpp"
#include "fixture.hpp"

#include <algorithm>
#include <cmath>

using namespace knf;
using namespace knf::player;

using fixture::block;

namespace {

void stacked_parts() {
  // one stack must sound like independent pitched and panned paths, including
  // the modulator, its indexed FM wire, a driven ladder and the final drive.
  auto play = [](unsigned count, bool separate) {
    auto sound = fixture::simple_patch();
    sound.output.base[param::voices] = 2;
    auto& bass = sound.parts.front();
    bass.amp.base[param::pitch] = -12;
    bass.amp.base[param::r] = 5;

    for (unsigned i = 0; i < (separate ? count : 1); ++i) {
      const node_id base = 10 + i * 10;
      const double position = separate ? (2. * i - (count - 1)) / (count - 1) : 0.;
      auto& layer = sound.parts.emplace_back();
      layer.settings.id = base;
      layer.settings.base[param::stack] = separate ? 1 : count;
      layer.amp.base[param::stack_detune] = 24;
      layer.amp.base[param::stack_pan] = 81;
      layer.amp.id = base + 1;
      auto& amp = layer.amp.base;
      amp[param::pitch] = position * .24;
      amp[param::pan] = position * 81;
      amp[param::level] -= separate ? 20 * std::log10(count) : 0;
      amp[param::wait] = .5 + position * .25;
      amp[param::duration] = 100 + position * 25;
      amp[param::r] = 5;

      layer.sources.emplace_back(module_spec{module_kind::osc, base + 2});
      auto& driver = layer.sources.emplace_back(module_spec{module_kind::osc, base + 3});
      driver.module.base[param::ratio] = 1.5;
      driver.module.base[param::level] = 0;
      auto& fm = layer.wires.emplace_back(
          module_spec{module_kind::wire, base + 4}, base + 3, base + 2
      );
      fm.settings.base[param::link] = 4;
      fm.settings.base[param::depth] = 22 + 8 * position;
      auto& ladder = layer.inserts.emplace_back(module_spec{module_kind::ladder, base + 5});
      ladder.module.base[param::cut] = 1400 * std::exp2(position);
      layer.pre_amp = 1;
      layer.inserts.emplace_back(module_spec{module_kind::drive, base + 6});
      if (!separate) {
        auto route = [&](node_id id,
                         node_id from,
                         const module_spec& to,
                         const char* field,
                         double amount) {
          auto& mod = sound.routes.emplace_back();
          mod.settings.id = id;
          mod.from = from;
          mod.to = to.id;
          mod.port = fixture::parameter(to.kind(), field);
          mod.settings.base[param::amount] = amount;
        };
        const auto& index = sound.modulators.emplace_back(module_kind::combine, 89);
        route(90, ids::stackIndex, index, "left", 100);
        route(91, index.id, layer.amp, "wait", .25);
        route(92, index.id, layer.amp, "duration", 25);
        route(93, ids::stackIndex, fm.settings, "depth", 8);
        route(94, ids::stackIndex, layer.inserts.front().module, "cut", 12);
      }
    }

    instrument player(48000);
    player.install(program::prepare(sound));
    CHECK(player.current());
    CHECK(player.current()->parts().front().timing.size() == limits::voices);
    CHECK(
        player.current()->parts().back().timing.size() ==
        limits::voices * (separate ? 1 : count)
    );
    player.note_on({1, 48, 73});

    std::array<block, 24> result;
    for (unsigned i = 0; i < result.size(); ++i) {
      if (i == 2) {
        player.note_on({2, 60, 97});
      }
      if (i == 4) {
        player.key_tuning(2, .4);
        if (!separate) {
          player.install(program::prepare(sound), false);
        }
      }
      if (i == 6) {
        player.note_on({3, 67, 87});
        CHECK(player.inspect().count == 2);
        player.note_off(1);
      }
      if (i == 9) {
        player.note_off();
      }
      result[i].render(player);
    }
    CHECK(!result[3].silent());
    CHECK(player.inspect().count == 0);
    return result;
  };

  for (unsigned n : {2, 3, 4}) {
    const auto stack = play(n, false);
    const auto independent = play(n, true);
    for (unsigned i = 0; i < stack.size(); ++i) {
      for (unsigned j = 0; j < stack[i].left.size(); ++j) {
        CHECK(std::abs(stack[i].left[j] - independent[i].left[j]) < 2e-6f);
        CHECK(std::abs(stack[i].right[j] - independent[i].right[j]) < 2e-6f);
      }
    }
  }
}

void stack_movement_scope() {
  auto sound = fixture::simple_patch();
  auto& layer = sound.parts.front();
  layer.amp.base[param::wait] = 5;
  layer.amp.base[param::stack_pan] = layer.amp.base[param::stack_detune] = 0;
  sound.modulators.emplace_back(module_kind::slew, 4);

  auto route = [&](node_id id, node_id from, node_id to, module_kind kind, double amount) {
    auto& move = sound.routes.emplace_back();
    move.settings.id = id;
    move.from = from;
    move.to = to;
    move.port = fixture::parameter(kind, "level");
    move.settings.base[param::amount] = amount;
  };
  route(5, ids::wheel, 4, module_kind::slew, 60);
  route(6, 4, 2, module_kind::amp, -24);

  auto play = [&] {
    instrument player(48000);
    player.install(program::prepare(sound));
    player.mod_wheel(1);
    player.note_on({1, 60});
    block audio;
    for (unsigned i = 0; i < 6; ++i) {
      audio.render(player);
    }
    return audio;
  };

  // the wheel moves before the part starts. only an enabled member input
  // on a stacked part can give this movement a different local clock.
  const auto plain = play();
  CHECK(!plain.silent());
  route(7, ids::stackIndex, 4, module_kind::slew, 30);
  CHECK(play() == plain);
  layer.settings.base[param::stack] = 2;
  CHECK(play() != plain);
  sound.routes.back().settings.base[param::on] = 0;
  CHECK(play() == plain);
}

void stack_tap() {
  auto sound = fixture::simple_patch();
  auto& layer = sound.parts.front();
  layer.settings.base[param::stack] = 2;
  layer.amp.base[param::stack_pan] = 100;
  layer.inserts.emplace_back(module_spec{module_kind::ladder, 4});
  const auto count = fixture::parameter(module_kind::part, "stack");

  instrument live(48000), reference(48000);
  for (auto* player : {&live, &reference}) {
    player->install(program::prepare(sound));
    player->listen(1, 1);
    player->note_on({1, 59});
  }
  block a, b;
  a.render(live);
  b.render(reference);
  CHECK(!a.silent() && a == b);
  CHECK(std::ranges::all_of(a.right, [](float x) { return x == 0; }));

  // a held member keeps its phase and filter. only its share of the sum changes.
  CHECK(!live.set({1, count, stroke::shared, 4}));
  layer.settings.base[param::stack] = 4;
  live.install(program::prepare(sound), false);
  a.render(live);
  b.render(reference);
  for (unsigned i = 0; i < a.left.size(); ++i) {
    CHECK(std::abs(2 * a.left[i] - b.left[i]) < 1e-6);
  }

  live.listen(1, 4);
  a.render(live);
  a.render(live);
  CHECK(!a.silent());
  CHECK(std::ranges::all_of(a.left, [](float x) { return x == 0; }));

  // dropping the isolated member must not leave a silent instrument.
  layer.settings.base[param::stack] = 1;
  live.install(program::prepare(sound), false);
  a.render(live);
  CHECK(!a.silent() && a.left == a.right);
}

} // namespace

void check_part_stack() {
  stacked_parts();
  stack_movement_scope();
  stack_tap();
}
