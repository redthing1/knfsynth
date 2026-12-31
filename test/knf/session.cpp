#include "host/native/session.hpp"
#include "check.hpp"
#include "preset.hpp"

#include <cmath>
#include <iostream>
#include <thread>

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

using namespace knf;

namespace {

using fixture::published;

player::edit slot_edit(const document::automation_slot& slot, double value) {
  CHECK(slot.field);
  const auto index = unsigned(slot.field - ports(slot.kind).data());
  return {slot.id, index, stroke::shared, value};
}

void published_controls() {
  // A macro added to a saved patch must work before the editor is opened.
  const auto legacy = published("tabletop", R"("n1")");
  const auto old = document::open(legacy);
  CHECK(!old.error && old.automation[1].id == 2 && old.automation[2].id == 3);
  const auto move = slot_edit(old.automation[1], 73);
  const auto restored = document::open(document::update(legacy, {&move, 1}));
  CHECK(!restored.error && restored.sound->find(2)->base.value() == 73);

  const auto file = published("tabletop", R"("n1","","n5.playback","n29.cut","n29.mix")");
  const auto opened = document::open(file);
  CHECK(!opened.error);
  const auto& slots = opened.automation;
  CHECK(slots[0].field == port(module_kind::macro, "value") && slots[0].name == "Snap");
  CHECK(!slots[1].id && !slots[1].field);
  CHECK(slots[2].field == port(module_kind::repeat, "playback"));
  CHECK(opened.sound->find(5)->base.playback() == 1);
  CHECK(slots[3].id == slots[4].id && slots[3].name == "Bite" && slots[3].part == "Fingers");

  const std::array edits{
      slot_edit(slots[0], 47.5),
      slot_edit(slots[2], 0),
      slot_edit(slots[3], 731),
      slot_edit(slots[4], 22.5)
  };
  const auto saved = document::update(file, edits);
  const auto recalled = document::open(saved);
  CHECK(!recalled.error);
  CHECK(recalled.sound->find(1)->base.value() == 47.5);
  CHECK(recalled.sound->find(5)->base.playback() == 0);
  const auto* filter = recalled.sound->find(29);
  CHECK(filter->base.cut() == 731 && filter->base.mix() == 22.5);
  CHECK(filter->values(stroke::alternate).cut() == 920);
  CHECK(document::update(saved, edits) == saved);

  // a missing optional field has a playback default but no shared value to edit.
  constexpr std::string_view playback = R"("playback":1,)";
  auto absent = file;
  absent.erase(absent.find(playback), playback.size());
  CHECK(document::validate(absent));
  CHECK(document::update(absent, edits).empty());

  auto invalid = slot_edit(slots[3], 12);
  invalid.scope = stroke::alternate;
  CHECK(document::update(file, {&invalid, 1}).empty());
  invalid = slot_edit(slots[2], .5);
  CHECK(document::update(file, {&invalid, 1}).empty());
  invalid = slot_edit(slots[3], 18);
  invalid.port = unsigned(port(slots[3].kind, "q") - ports(slots[3].kind).data());
  CHECK(document::update(file, {&invalid, 1}).empty());
}

// a host can send automation before the editor has opened an earlier sound.
void oscillator_automation() {
  auto file = fixture::preset_file("init");
  file.insert(1, R"("automation":["n3.depth","n3.ratio"],)");
  const auto osc = file.find(R"("kind":"osc")");
  CHECK(osc != file.npos);
  file.insert(osc, R"("link":1,"depth":24,"to":"",)");

  const auto before = document::open(file);
  CHECK(!before.error);
  const auto& depth = before.automation[0];
  CHECK(depth.kind == module_kind::wire && depth.id != 3);
  CHECK(before.automation[1].id == 3);
  CHECK(before.sound->find(depth.id)->base.depth() == 24);
  const std::array edits{slot_edit(depth, 49), slot_edit(before.automation[1], 2)};
  const auto saved = document::update(file, edits);
  const auto after = document::open(saved);
  CHECK(!after.error && after.automation[0].id == depth.id);
  CHECK(after.sound->find(depth.id)->base.depth() == 49);
  CHECK(after.sound->find(3)->base.ratio() == 2);
  CHECK(document::update(saved, edits) == saved);
}

void published_paths() {
  // a return nested under a mixer and a send owned by one part.
  const auto mix = published("relay", R"("n51.feedback","n52.level")");
  const auto loaded = document::open(mix);
  CHECK(!loaded.error);
  CHECK(loaded.automation[1].name == "Echo" && loaded.automation[1].part == "Wire");
  const std::array changes{
      slot_edit(loaded.automation[0], 31), slot_edit(loaded.automation[1], 17)
  };
  const auto again = document::open(document::update(mix, changes));
  CHECK(!again.error);
  CHECK(again.sound->find(51)->base.feedback() == 31);
  CHECK(again.sound->find(52)->base.level() == 17);

  // Both sides of Spar use the same id for different filter engines.
  const auto file = published("spar", R"("n8.cut")");
  const auto first = document::open(file);
  CHECK(!first.error && first.active == 0);
  const auto change = slot_edit(first.automation[0], 742.125);
  const auto saved = document::update(file, {&change, 1});
  constexpr std::string_view cut = R"("cut":570)";
  auto expected = file;
  expected.replace(expected.find(cut), cut.size(), R"("cut":742.125)");
  CHECK(saved == expected);

  auto other = file;
  constexpr std::string_view selected = R"("active":0)";
  other.replace(other.find(selected), selected.size(), R"("active":1)");
  CHECK(!document::validate(other));
  CHECK(document::update(other, {&change, 1}).empty());
  CHECK(document::validate(published("spar", R"("n8.morph")")));

  for (auto bad :
       {R"("n1.value")",
        R"("n5")",
        R"("n05.playback")",
        R"("n5.grid")",
        R"("n5.length")",
        R"("n18.amount")",
        R"("n29.cut","n29.cut")",
        R"("n29.cut.more")",
        R"("n7B.n29.cut")",
        R"("main.level")",
        "null"}) {
    CHECK(document::validate(published("tabletop", bad)));
  }
}

void change_sound(host::session& session, const std::string& data) {
  CHECK(session.load(data));
  CHECK(session.current().save() == data);
  auto& instrument = session.begin_block();
  CHECK(session.current().find(101)->node);
  CHECK(instrument.set(101, 7.125));
  CHECK(!instrument.set(101, 101));
  CHECK(!instrument.set(3, -1.5));
  CHECK(!instrument.set(101, std::nan("")));
  CHECK(!instrument.set(999, 0.4));

  // a host may flush an automation change before activation.
  CHECK(!session.activate(0));
  CHECK(session.activate(48000));
  auto& engine = instrument.player();
  const auto macro = session.current().find(101)->node;
  CHECK(engine.current()->find(macro)->base.value() == 7.125);
  CHECK(instrument.set(101, 64.25));
  CHECK(instrument.set(1, -11.25));
  CHECK(instrument.set(3, -1));
  CHECK(engine.current()->find(macro)->base.value() == 64.25);

  CHECK(!session.load("{}"));
  CHECK(&instrument == &session.begin_block());
  session.deactivate();
  CHECK(session.activate(96000));
  CHECK(instrument.player().current()->find(macro)->base.value() == 64.25);
  CHECK(instrument.player().current()->settings().output.base.level() == -11.25);
}

void reuse_kit(host::session& session, const std::string& edit) {
  auto& output = session.begin_block();
  auto first_take = [&]() {
    const auto& settings = output.player().current()->settings();
    return std::get<recording_ptr>(settings.parts[0].sources[0].module.drawing);
  };
  auto original = first_take();
  CHECK(original);
  CHECK(session.remember(edit));
  CHECK(!session.remember("{}"));
  CHECK(first_take() == original);
  const auto edited = session.current().save();
  CHECK(!document::validate(edited));
  CHECK(session.revise(edit, {.reuse = true}));
  session.begin_block();
  CHECK(first_take() == original);
  CHECK(output.set(101, 64.25) && output.set(1, -11.25) && output.set(3, -1));
  CHECK(session.current().save() == edited);
  session.deactivate();
  CHECK(session.activate(44100));
  CHECK(first_take() == original);
  CHECK(session.current().save() == edited);

  CHECK(session.revise(edited));
  session.begin_block();
  CHECK(first_take() == original);

  auto replaced = edited;
  constexpr std::string_view tag = R"("pcm":")";
  for (size_t pos = 0; (pos = replaced.find(tag, pos)) != replaced.npos;) {
    pos += tag.size();
    replaced[pos] = replaced[pos] == 'A' ? 'B' : 'A';
  }
  CHECK(session.revise(replaced));
  session.begin_block();
  CHECK(first_take() != original);
  CHECK(first_take()->audio != original->audio);
  CHECK(session.revise(edited));
  session.begin_block();
  CHECK(first_take()->audio == original->audio);
}

void edit_while_holding(host::device kind, const std::string& data) {
  host::session live(kind), reference(kind);
  const auto play = [&](host::session& session) {
    CHECK(session.load(data));
    CHECK(session.activate(48000));
    auto& output = session.begin_block();
    const auto& pads = output.player().current()->settings().pads;
    const auto pitch = pads.empty() ? 32 : pads.front().key;
    output.play(output.keys.midi(0x90, pitch, 103));
  };
  play(live);
  play(reference);
  auto& engine = live.begin_block().player();
  auto& baseline = reference.begin_block().player();
  std::array<float, 503> l, r, x, y;
  for (int i = 0; i < 7; ++i) {
    engine.render(l, r);
    baseline.render(x, y);
    CHECK(l == x && r == y);
    CHECK(live.revise(data));
    CHECK(!live.revise("{}"));
    CHECK(live.revise(data));
    CHECK(&live.begin_block().player() == &engine);
    CHECK(engine.inspect().now == player::frame(l.size() * (i + 1)));
    CHECK(engine.inspect().count == baseline.inspect().count);
  }
  CHECK(engine.inspect().count > 0);

  CHECK(live.load(data));
  CHECK(live.revise(data));
  auto& restarted = live.begin_block();
  CHECK(restarted.player().inspect().now == 0);
  CHECK(restarted.player().inspect().count == 0);
  CHECK(restarted.keys.release({}).empty());

  engine.loop(true);
  engine.render(l, r);
  CHECK(live.load(data));
  auto& next = live.begin_block().player();
  CHECK(next.inspect().running);
  CHECK(next.inspect().now == 0);
  next.reset();
  CHECK(!next.inspect().running);
}

void swap_while_playing(host::session& session, const std::string& data) {
  std::atomic<bool> stop{};
  std::atomic<unsigned> blocks{};
  std::thread audio([&] {
    std::array<float, 127> left, right;
    while (!stop.load()) {
      auto& sound = session.begin_block();
      auto& player = sound.player();
      const auto& pads = player.current()->settings().pads;
      const int key = pads.empty() ? 48 : pads[0].key;
      if (blocks % 4 == 0) {
        player.note_on({1, key, 98});
      }
      if (blocks % 4 == 3) {
        player.note_off(1);
      }
      CHECK(sound.set(101, blocks % 101));
      player.render(left, right);
      for (float sample : left) {
        CHECK(std::isfinite(sample));
      }
      ++blocks;
    }
  });

  while (!blocks.load()) {
    std::this_thread::yield();
  }
  for (int i = 0; i < 32; ++i) {
    CHECK(i % 3 ? session.revise(data) : session.load(data));
    auto saved = session.current().save();
    CHECK(!document::validate(saved));
  }
  stop.store(true);
  audio.join();
  CHECK(blocks > 0);
  session.deactivate();
}

void factory() {
  for (const auto& sound : host::library()) {
    host::session session(sound.kind);
    std::string file(sound.file);
    CHECK(session.load(file));
    CHECK(session.current().save() == file);
    if (sound.initial) {
      change_sound(session, file);
      const auto saved = session.current().save();
      edit_while_holding(sound.kind, saved);
      swap_while_playing(session, saved);
    }
  }
}
} // namespace

int main(int argc, char** argv) {
  if (argc == 1) {
    published_controls();
    published_paths();
    oscillator_automation();
    factory();
    return 0;
  }
  CHECK(argc == 2);
#ifdef _WIN32
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
#endif
  using host::device;
  std::string file, edit;
  CHECK(std::getline(std::cin, file));
  CHECK(std::getline(std::cin, edit));
  const bool drum = std::string_view(argv[1]) == "Drum";
  CHECK(!host::sound::open(drum ? device::voice : device::drum, file));

  host::session session(drum ? device::drum : device::voice);
  change_sound(session, file);
  if (drum) {
    reuse_kit(session, edit);
  }
  const auto saved = session.current().save();
  CHECK(!saved.empty());
  edit_while_holding(drum ? host::device::drum : host::device::voice, saved);
  swap_while_playing(session, saved);

  std::cout << saved;
  CHECK(std::cout.good());
}
