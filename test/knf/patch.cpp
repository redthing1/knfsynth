#include "fixture.hpp"
#include "knf/player/modulation.hpp"
#include "knf/player/program.hpp"

using namespace knf;
using namespace knf::player;

namespace {

void check_catalog() {
  control_values scratch;
  for (unsigned i = 0; i < unsigned(module_kind::count); ++i) {
    const auto kind = module_kind(i);
    auto values = defaults(kind);
    const auto fields = ports(kind);
    CHECK(values.kind() == kind);
    CHECK(fields.size() <= limits::ports);

    for (const auto& info : fields) {
      CHECK(values[info.field] == info.initial);
    }

    for (unsigned j = 0; j < fields.size(); ++j) {
      values[fields[j].field] = i + j + .5;
    }
    scratch.copy_ports(values);
    CHECK(scratch.kind() == kind);
    for (unsigned j = 0; j < fields.size(); ++j) {
      CHECK(values[fields[j].field] == i + j + .5);
      CHECK(scratch[fields[j].field] == values[fields[j].field]);
    }
  }
}

void check_layers() {
  module_spec wave(module_kind::wave, 1);
  CHECK(!wave.valid());
  harmonic_frames drawing{};
  drawing.tones[0][3] = 1;
  CHECK(wave.set_drawing(stroke::shared, make_drawing(drawing)));
  CHECK(wave.valid());

  const auto copy = wave;
  const auto& shared = drawing_as<harmonic_frames>(copy.shape(stroke::shared));
  CHECK(&shared == &drawing_as<harmonic_frames>(wave.shape(stroke::shared)));

  wave.enable_strokes();
  auto alternate = drawing;
  alternate.tones[1][6] = .75;
  alternate.pace[6] = -.7;
  CHECK(wave.set_drawing(stroke::alternate, make_drawing(alternate)));
  CHECK(drawing_as<harmonic_frames>(wave.shape(stroke::main)) == drawing);
  CHECK(drawing_as<harmonic_frames>(wave.shape(stroke::alternate)) == alternate);

  CHECK(!wave.set_drawing(stroke::alternate, make_drawing(noise_field{})));
  CHECK(wave.set_drawing(stroke::alternate, {}));
  CHECK(drawing_as<harmonic_frames>(wave.shape(stroke::alternate)) == drawing);

  auto replacement = make_drawing(alternate);
  CHECK(wave.exchange_drawing(stroke::shared, replacement));
  CHECK(&drawing_as<harmonic_frames>(replacement) == &shared);
  CHECK(drawing_as<harmonic_frames>(wave.shape(stroke::alternate)) == alternate);
  CHECK(shared == drawing);
}

void check_bank_strokes() {
  module_spec bank(module_kind::bank, 1);
  bank.enable_strokes();
  partial_bank shape;
  shape.group = {0, 1};
  shape.offsets = {0, 0};
  shape.points.push_back({0, {1}, {0, 0}});
  CHECK(!bank.set_drawing(stroke::shared, make_drawing(shape)));

  shape.points[0].levels.push_back(.4);
  CHECK(bank.set_drawing(stroke::shared, make_drawing(shape)));
  shape.points[0].levels[1] = .8;
  const auto alternate = make_drawing(shape);
  CHECK(bank.set_drawing(stroke::alternate, alternate));

  // a rejected drawing must never mean "inherit the shared stroke".
  shape.points[0].phases[1] = .6;
  auto invalid = make_drawing(shape);
  CHECK(!bank.exchange_drawing(stroke::alternate, invalid));
  CHECK(
      &drawing_as<partial_bank>(bank.shape(stroke::alternate)) ==
      &drawing_as<partial_bank>(alternate)
  );

  auto replacement = bank.shape(stroke::shared);
  auto next = std::move(replacement);
  CHECK(!bank.exchange_drawing(stroke::alternate, replacement));
  CHECK(bank.exchange_drawing(stroke::alternate, next));
  CHECK(&drawing_as<partial_bank>(next) == &drawing_as<partial_bank>(alternate));
}

void check_recordings() {
  auto data = std::make_shared<recording>();
  data->rate = 48000;
  data->audio = {0, .5f, 0};
  std::weak_ptr<const recording> lifetime = data;

  module_spec take(module_kind::take, 1);
  CHECK(!take.set_drawing(stroke::shared, recording_ptr{}));
  CHECK(take.set_drawing(stroke::shared, data));
  take.enable_strokes();
  CHECK(take.set_drawing(stroke::alternate, data));
  data.reset();

  CHECK(
      take.set_drawing(stroke::shared, std::make_shared<recording>(recording{2, 44100, {0, 0}}))
  );
  CHECK(!lifetime.expired());
  CHECK(std::get<recording_ptr>(take.shape(stroke::alternate))->audio[1] == .5f);

  CHECK(take.set_drawing(stroke::alternate, {}));
  CHECK(lifetime.expired());
}

void check_modulation() {
  module_spec amp(module_kind::amp, 1);
  amp.base[param::pan] = 90;
  amp.enable_strokes();
  const auto pan = fixture::parameter(module_kind::amp, "pan");

  route up, down;
  up.to = down.to = amp.id;
  up.from = ids::velocity;
  down.from = ids::pressure;
  up.port = down.port = pan;
  up.settings.base[param::amount] = 50;
  down.settings.base[param::amount] = -70;
  down.settings.enable_strokes();
  const auto amount = fixture::parameter(module_kind::route, "amount");

  control_values current;
  target output(amp);
  CHECK(output.connect(up, {}));
  CHECK(output.connect(down, {}));

  modulation_frame frame;
  frame.input(ids::velocity) = frame.input(ids::pressure) = 1;
  CHECK(output.read(current, stroke::main, frame).values.pan() == 70);
  CHECK(down.settings.set(amount, stroke::alternate, -10));
  control_values separate;
  const auto main = output.read(current, stroke::main, frame);
  const auto alternate = output.read(separate, stroke::alternate, frame);
  CHECK(main.values.pan() == 70);
  CHECK(alternate.values.pan() == 100);

  CHECK(amp.set(pan, stroke::main, -25));
  CHECK(amp.set(pan, stroke::shared, 40));
  CHECK(output.read(current, stroke::alternate, frame).values.pan() == 80);
  CHECK(output.read(current, stroke::main, frame).values.pan() == -45);
  CHECK(amp.set(pan, stroke::main, std::nullopt));
  CHECK(output.read(current, stroke::main, frame).values.pan() == 20);

  down.via = 1234;
  CHECK(!output.connect(down, {}));
  down.via = ids::key;
  down.settings.base[param::amount] = -1000;
  CHECK(!output.connect(down, {}));
}

void check_shared_modulation() {
  module_spec echo(module_kind::echo, 4);
  echo.base[param::level] = -12;
  control_values current;
  target output(echo);

  route link;
  link.from = ids::random;
  link.via = ids::velocity;
  link.to = echo.id;
  link.port = fixture::parameter(echo.kind(), "level");
  link.settings.base[param::amount] = 8;
  CHECK(output.connect(link, {}));

  modulation_frame old, recent;
  old.input(ids::random) = -.75;
  old.input(ids::velocity) = .5;
  recent.input(ids::random) = .25;
  recent.input(ids::velocity) = 1;
  shared_controls chord{&recent, &old, {&recent, &old}, 2};
  CHECK(output.read(current, chord).values.level() == -10);

  link.settings.base[param::follow] = 1;
  CHECK(output.read(current, chord).values.level() == -15);
  chord.held = nullptr;
  CHECK(output.read(current, chord).values.level() == -12);

  // peak compares each note after via scaling, keeping the sign of the winner.
  link.settings.base[param::follow] = 2;
  CHECK(output.read(current, chord).values.level() == -15);
  recent.input(ids::random) = .375;
  CHECK(output.read(current, chord).values.level() == -9);
  recent.input(ids::random) = .5;
  CHECK(output.read(current, chord).values.level() == -8);
  CHECK(output.read(current, stroke::shared, old).values.level() == -15);

  chord.count = 0;
  CHECK(output.read(current, chord).values.level() == -12);
  link.settings.base[param::follow] = 0;
  CHECK(output.read(current, chord).values.level() == -8);
}

void check_contour() {
  module_spec movement(module_kind::contour, 1);
  movement.base[param::time] = 100;
  movement.base[param::r] = 40;

  contour_shape shape{{{0, 0}, {.25, 1}, {.5, .25}, {1, .75}}, {{.5, .375}, {1, .875}}, 1};
  CHECK(movement.set_drawing(stroke::shared, make_drawing(shape)));

  const auto at = [&](double age, double gate = 1000.) {
    return envelope_time{age, gate}.sample({movement.base, movement.drawing});
  };
  CHECK(at(-1) == 0);
  CHECK(at(25) == 1);
  CHECK(at(100) == .75);
  CHECK(at(150) == .25);
  CHECK(at(175) == 1);
  CHECK(std::abs(at(200) - .25) < 1e-12);

  movement.base[param::mode] = double(contour_mode::loop);
  CHECK(at(100) == 1);
  CHECK(at(125) == .25);
  CHECK(at(175) == 1);
  for (double gate : {0., 8., 26., 51., 100., 173., 366.}) {
    CHECK(at(gate) == at(gate, gate));
    CHECK(std::abs(at(gate) - at(gate + 1e-8, gate)) < 1e-8);
    CHECK(at(gate + 20, gate) == .375);
    CHECK(at(gate + 40, gate) == .875);
  }

  movement.base[param::mode] = double(contour_mode::hold);
  CHECK(at(200) == .75);
  shape.loop = 3;
  CHECK(!movement.set_drawing(stroke::shared, make_drawing(shape)));
  CHECK(at(200) == .75);
}

void check_part_time() {
  std::array mods{module_spec(module_kind::env, 4)};
  auto& env = mods.front().base;
  env[param::a] = 2;
  env[param::clock] = 1;
  module_spec amp(module_kind::amp, 1);
  amp.base[param::wait] = 20;
  amp.base[param::length] = 40;
  amp.base[param::level] = -14;
  control_values current;
  target dest(amp);

  // add the dependent controls first. route order must not change the onset.
  route pan, level, onset;
  pan.to = level.to = onset.to = amp.id;
  level.from = onset.from = pan.via = mods.front().id;
  pan.from = ids::velocity;
  pan.port = fixture::parameter(amp.kind(), "pan");
  level.port = fixture::parameter(amp.kind(), "level");
  onset.port = fixture::parameter(amp.kind(), "wait");
  pan.settings.base[param::amount] = 100;
  level.settings.base[param::amount] = 8;
  onset.settings.base[param::amount] = 16;
  route accent;
  accent.from = ids::velocity;
  accent.to = mods.front().id;
  accent.port = fixture::parameter(module_kind::env, "a");
  accent.settings.base[param::amount] = 6;
  modulation_plan plan(mods);
  CHECK(plan.nodes.front().connect(accent, plan));
  CHECK(plan.schedule());
  CHECK(dest.connect(level, plan));
  CHECK(dest.connect(pan, plan));
  CHECK(dest.connect(onset, plan));

  modulation_frame frame;
  frame.input(ids::velocity) = 1;
  frame.custom(0) = .25;
  frame.key = {28, 3};
  const auto hit = dest.trigger(current, stroke::shared, frame);
  CHECK(hit.amp.wait() == 24 && hit.gate == 64);
  CHECK(hit.local.age == 4 && hit.local.gate == 40);
  CHECK(hit.amp.level() == -10 && hit.amp.pan() == 50);

  // a stack still gets onset from key time. both a source and a via
  // see the same stretched contour once the part clock starts.
  const auto slow =
      dest.trigger(current, stroke::shared, frame, 200, {}, {nullptr, {}, 0, {1, 2}});
  CHECK(slow.amp.wait() == 24 && slow.gate == 104);
  CHECK(slow.local.age == 2 && slow.local.gate == 40);
  CHECK(slow.amp.level() == -12 && slow.amp.pan() == 25);

  amp.base[param::gate] = 1;
  const auto lift = dest.trigger(current, stroke::shared, frame);
  CHECK(lift.local.age == 1 && lift.amp.pan() == 12.5);

  env[param::clock] = 0;
  const auto key = dest.trigger(current, stroke::shared, frame);
  CHECK(key.amp.level() == -12 && key.amp.pan() == 25);

  amp.base[param::length] = 0;
  const auto release = dest.trigger(current, stroke::shared, frame, 200);
  CHECK(release.gate == 24 + 230 && release.local.gate == 115);

  amp.base[param::gate] = 0;
  frame.key.gate = 68;
  const auto held = dest.trigger(current, stroke::shared, frame, 200);
  CHECK(held.gate == 68 && held.local.gate == 22);
}

void check_preparation() {
  auto sound = fixture::simple_patch();
  auto& sources = sound.parts[0].sources;
  sources.push_back({module_spec(module_kind::pulse, 4)});
  sources.push_back({module_spec(module_kind::osc, 5)});
  auto& wires = sound.parts[0].wires;
  wires.push_back({module_spec(module_kind::wire, 6), 4, 3});
  wires.push_back({module_spec(module_kind::wire, 7), 5, 4});
  wires.push_back({module_spec(module_kind::wire, 8), 5, 3});

  auto patch = program::prepare(sound);
  CHECK(patch);
  const auto& order = patch->parts()[0].sources;
  CHECK(order.size() == 3);
  CHECK(order[0].controls.spec().id == 5 && order[0].outputs.size() == 2);
  CHECK(order[0].outputs[0].to == 1 && order[0].outputs[1].to == 2);
  CHECK(order[1].controls.spec().id == 4 && order[1].ports.audio);
  CHECK(order[1].outputs.size() == 1 && order[1].outputs.front().to == 2);
  const auto depth = fixture::parameter(module_kind::wire, "depth");
  CHECK(patch->set({8, depth, stroke::shared, 38}) == edit_result::applied);
  CHECK(order[0].outputs[1].controls.spec().base.depth() == 38);
  CHECK(order[0].outputs[0].controls.spec().base.depth() == 24);
  CHECK(order[2].controls.spec().id == 3 && order[2].outputs.empty() && order[2].ports.audio);
  CHECK(patch->settings().parts[0].sources[0].module.id == 3);

  const auto level = fixture::parameter(module_kind::osc, "level");
  CHECK(patch->set({3, level, stroke::shared, 37.5}) == edit_result::applied);
  CHECK(order[2].controls.spec().base.level() == 37.5);
  CHECK(patch->set({3, level, stroke::alternate, 16}) == edit_result::rejected);
  CHECK(patch->set({3, level, stroke::shared, 101}) == edit_result::rejected);

  wires.back().to = 4;
  CHECK(!program::prepare(sound));
  wires.back().to = 999;
  CHECK(!program::prepare(sound));
  wires.back() = {module_spec(module_kind::wire, 8), 3, 5};
  CHECK(!program::prepare(sound));
  wires.pop_back();
  sources[1].module.id = 1;
  CHECK(!program::prepare(sound));
  CHECK(!program::prepare({}));
}

} // namespace

void check_patch() {
  check_catalog();
  check_layers();
  check_bank_strokes();
  check_recordings();
  check_modulation();
  check_shared_modulation();
  check_contour();
  check_part_time();
  check_preparation();
}
