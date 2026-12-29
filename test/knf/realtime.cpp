#include "fixture.hpp"
#include "knf/player/instrument.hpp"

extern bool in_audio_callback;

int main() {
  using namespace knf;
  using namespace knf::player;

  auto patch = fixture::simple_patch();
  auto& layer = patch.parts[0];
  layer.inserts.emplace_back(module_spec{module_kind::filter, 4});
  layer.sources.push_back({module_spec(module_kind::osc, 5)});
  layer.sources.back().mod_fx.emplace_back(module_spec{module_kind::drive, 322});
  layer.sources.back().mod_fx.emplace_back(module_spec{module_kind::filter, 323});
  layer.wires.push_back({module_spec(module_kind::wire, 320), 5, 3, 0});
  layer.wires.push_back({module_spec(module_kind::wire, 321), 5, 317, 322});
  layer.inserts.front().driver = 5;
  patch.inserts.emplace_back(module_spec{module_kind::drive, 6});
  layer.inserts.emplace_back(module_spec{module_kind::string, 310});
  patch.inserts.emplace_back(module_spec{module_kind::string, 311});

  auto& pair = layer.inserts.emplace_back(module_spec{module_kind::body, 312}).module;
  pair.base[param::coupling] = 6;
  pair.base[param::mode] = 2;
  pair.base[param::press] = 62;
  pair.base[param::breadth] = 28;
  pair.base[param::strike_map] = 1;
  pair.base[param::mallet] = 32;
  mode_shape shape;
  shape.levels.fill(.6);
  pair.drawing = make_drawing(shape);
  layer.sources.push_back({module_spec(module_kind::formant, 317)});
  layer.sources.push_back({module_spec(module_kind::bank, 7)});
  partial_bank bank{{{0, {1, .25}, {0, 0}}}, {0, 0}, {0, 1}};
  CHECK(layer.sources.back().module.set_drawing(stroke::shared, make_drawing(bank)));
  bank.points.front().levels.front() = .4;
  auto replacement = make_drawing(std::move(bank));

  auto& table = layer.sources.emplace_back(module_spec(module_kind::table, 70)).module;
  table.base[param::unison] = 2;
  std::array<wavetable::point, 2> cycles{};
  cycles.back().at = 1;
  cycles.front().samples.front() = 1;
  table.drawing = make_drawing(wavetable(cycles));
  std::array<drawing_data, 32> revisions;
  for (unsigned i = 0; i < revisions.size(); ++i) {
    cycles.back().samples[i] = .75f;
    revisions[i] = make_drawing(wavetable(cycles, nullptr, {6, 9}));
  }

  for (auto* chain : {&layer.inserts, &patch.inserts}) {
    const node_id base = chain == &layer.inserts ? 100 : 200;
    auto& mix = chain->emplace_back(module_spec{module_kind::parallel, base});
    for (node_id id = base + 1; id <= base + 3; ++id) {
      auto& path = mix.children.emplace_back(module_spec{module_kind::lane, id});
      path.module.base[param::level] = 25;
      path.children.emplace_back(module_spec{module_kind::filter, id + 10});
    }
  }

  patch.inserts.back().children.front().children.emplace_back(
      module_spec{module_kind::chorus, 300}
  );
  patch.inserts.back().children.back().children.emplace_back(
      module_spec{module_kind::room, 301}
  );

  auto& rule = patch.modulators.emplace_back(module_kind::repeat, 8);
  rule.drawing = make_drawing(repeat_grid{});
  rule.base[param::order] = 1;
  rule.base[param::division] = 0;
  layer.rule = rule.id;
  repeat_grid grid{};
  grid[0].pick = -2;
  grid[1].pitch = 12;
  auto steps = make_drawing(grid);

  auto& echoes = patch.inserts.emplace_back(module_spec{module_kind::echo, 302}).module;
  patch.modulators.emplace_back(module_kind::follower, 44);
  patch.listeners.push_back({44, layer.settings.id});
  auto& duck = patch.routes.emplace_back();
  duck.settings.id = 9;
  duck.from = ids::velocity;
  duck.via = 44;
  duck.to = echoes.id;
  duck.port = fixture::parameter(echoes.kind(), "level");
  duck.settings.base[param::follow] = 2;
  duck.settings.base[param::amount] = -16;

  // the attack reads a later macro and feeds a parallel path on each note.
  auto& motion = patch.modulators.emplace_back(module_kind::env, 40);
  motion.base[param::clock] = 1;
  patch.modulators.emplace_back(module_kind::macro, 41);
  auto& swell = patch.routes.emplace_back();
  swell.settings.id = 42;
  swell.from = 41;
  swell.to = 40;
  swell.port = fixture::parameter(module_kind::env, "a");
  swell.settings.base[param::amount] = 150;

  auto& raise = patch.routes.emplace_back();
  raise.settings.id = 43;
  raise.from = 40;
  raise.to = 101;
  raise.port = fixture::parameter(module_kind::lane, "level");
  raise.settings.base[param::amount] = 35;

  pattern pattern;
  for (unsigned i = 0; i < 16; ++i) {
    auto& step = pattern.grid.notes.emplace_back();
    step.settings.id = 10 + i;
    step.position = i;
  }

  auto other = pattern.grid;
  other.notes.back().settings.id = 90;
  std::vector<step::hold> values;

  instrument player(48000);
  player.install(program::prepare(patch, pattern));
  layer.settings.base[param::stack] = 4;
  layer.inserts[0].module = module_spec(module_kind::ladder, 4);
  layer.pre_amp = 1;
  auto swap = program::prepare(patch, pattern);
  CHECK(swap);
  layer.settings.base[param::stack] = 2;
  layer.inserts[0].module = module_spec(module_kind::edge, 4);
  layer.pre_amp = unsigned(layer.inserts.size());
  auto edge = program::prepare(patch, pattern);
  CHECK(edge);

  std::array<float, 137> left, right;
  const auto level = fixture::parameter(module_kind::osc, "level");
  const auto count = fixture::parameter(module_kind::osc, "unison");
  const auto centre = fixture::parameter(module_kind::formant, "centre");
  const auto odd = fixture::parameter(module_kind::table, "odd");
  const auto swing = fixture::parameter(module_kind::transport, "swing");
  const auto gain = fixture::parameter(module_kind::lane, "level");
  const auto felt = fixture::parameter(module_kind::body, "felt");
  const auto spot = fixture::parameter(module_kind::body, "spot");

  in_audio_callback = true;
  player.loop(true);
  for (unsigned i = 0; i < 32; ++i) {
    player.note_on({100 + i, 36 + int(i), 110});
    player.aftertouch(i / 32.);
    player.key_pressure(100 + i, 1 - i / 32.);
    player.key_tuning(100 + i, i / 8. - 2);
    CHECK(player.set({312, felt, stroke::shared, double(3 * i)}));
    CHECK(player.set({312, spot, stroke::shared, double(3 * i)}));
    CHECK(player.set({317, centre, stroke::shared, 1. + i}));
    CHECK(player.replace_drawing(8, stroke::shared, steps));
    CHECK(player.replace_drawing(7, stroke::shared, replacement));
    CHECK(player.set({70, odd, stroke::shared, 6. * i - 93}));
    CHECK(player.replace_drawing(70, stroke::shared, revisions[i]));
    constexpr unsigned probes[]{
        1,
        2,
        source_taps::band,
        source_taps::rest,
        source_taps::member + 2,
        source_taps::peak + source_taps::peak_steps * 3
    };
    player.listen(70, probes[i % std::size(probes)]);
    CHECK(
        drawing_as<partial_bank>(replacement).points.front().levels.front() == (i % 2 ? .4 : 1)
    );
    CHECK(player.exchange_phrase(other));
    CHECK(player.exchange_holds(10, values));
    CHECK(player.set({3, level, stroke::shared, double(i)}));
    CHECK(player.set({3, count, stroke::shared, 1. + (i % limits::unison)}));
    CHECK(player.set({101, gain, stroke::shared, double(i)}));
    CHECK(player.set({ids::loop, swing, stroke::shared, double(i)}));
    player.render(left, right);
    player.inspect();
  }
  CHECK(player.set({302, fixture::parameter(module_kind::echo, "on"), stroke::shared, 0}));
  for (node_id id : {300u, 301u, 302u}) {
    player.listen(id, 1);
    player.render(left, right);
  }
  auto retired = player.install(std::move(swap), false);
  player.solo(1);
  player.render(left, right);
  auto previous = player.install(std::move(edge), false);
  player.listen(4);
  player.render(left, right);
  player.note_off();
  player.loop(false);
  player.panic();
  in_audio_callback = false;
}
