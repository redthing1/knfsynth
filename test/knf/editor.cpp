#include "check.hpp"
#include "fixture.hpp"
#include "host/editor/connection.hpp"
#include "preset.hpp"

#include <cmath>

using knf::param;
using namespace knf::host;
extern bool in_audio_callback;

namespace {
struct gestures : gesture_sink {
  unsigned count{};
  bool active{};
  double last{};

  void begin(unsigned id) noexcept override {
    CHECK(id == 101 && !active);
    active = true;
  }

  void value(unsigned id, double x) noexcept override {
    CHECK(id == 101 && active);
    last = x;
    ++count;
  }

  void end(unsigned id) noexcept override {
    CHECK(id == 101 && active);
    active = false;
  }
};

using fixture::preset_file;

std::string value_change(const sound& patch, double value) {
  const auto* p = patch.find(101);
  CHECK(p && p->node);
  return R"({"local":0,"target":)" + std::to_string(p->node) + R"(,"index":)" +
         std::to_string(p->port) + R"(,"value":)" + std::to_string(value) + "}";
}

std::string panel(const sound& patch, double value, std::string type = "panel") {
  return R"({"type":")" + type + R"(","changes":[)" + value_change(patch, value) + "]}";
}

void live_material() {
  using namespace knf;
  session project(device::voice);
  auto window = std::make_unique<editor::connection>(project);
  CHECK(project.load(preset_file("undertow")));
  CHECK(project.activate(48000));
  window->receive("ready");
  window->display(48000);
  auto& perf = project.begin_block();
  auto& player = perf.player();
  const auto* sound = player.current();
  const auto& settings = sound->settings();
  const auto& source = settings.parts[0].sources[0].module;
  const auto& note = sound->preview().grid.notes.front();
  const auto& roll = settings.modulators.front();
  player.note_on({125, 40, 105});

  const auto panel =
      R"({"type":"panel","changes":[{"target":)" + std::to_string(source.id) +
      R"(,"kind":"bank","drawing":{"offsets":[0,0],"group":[0,1],"points":[{"at":0,"levels":[0.5,0.7],"phases":[0,0]}]}},{"target":)" +
      std::to_string(note.settings.id) + R"(,"holds":[)" + std::to_string(roll.id) +
      R"(,-0.75]}]})";
  CHECK(window->receive(panel) == editor::result::sent);
  gestures host;
  window->consume(perf, host);
  CHECK(player.current() == sound && player.inspect().count == 1);
  CHECK(drawing_as<partial_bank>(source.drawing).points.front().levels[1] == .7);
  CHECK(
      note.holds.size() == 1 && note.holds[0].target == roll.id && note.holds[0].value == -.75
  );
  CHECK(!host.count);
  CHECK(
      window->receive(
          R"({"type":"panel","changes":[{"target":1,"kind":"bank","drawing":{}}]})"
      ) == editor::result::invalid
  );
  const auto phrase = R"({"type":"phrase","data":{"steps":8,"events":[
    {"kind":"event","name":"Strike","id":"n9876","pad":"","step":4,
     "key":69,"v":108,"hold":1,"offset":0,"alt":false,"holds":{}}
  ]}})";
  CHECK(window->receive(phrase) == editor::result::sent);
  CHECK(
      window->receive(R"({"type":"phrase","data":{"steps":0,"events":[]}})") ==
      editor::result::invalid
  );
  CHECK(
      window->receive(R"({"type":"panel","changes":[{"target":9876,"index":0,"value":83}]})") ==
      editor::result::sent
  );
  window->consume(perf, host);
  CHECK(player.current() == sound && player.inspect().count == 1);
  CHECK(sound->preview().grid.steps == 8 && sound->preview().grid.notes.size() == 1);
  CHECK(sound->find_step(9876) && sound->find(9876)->base.v() == 83);
  CHECK(
      window->receive(R"({"type":"phrase","data":{"steps":1,"events":[]}})") ==
      editor::result::sent
  );
  window->consume(perf, host);
  CHECK(sound->preview().grid.steps == 1 && sound->preview().grid.notes.empty());
  project.deactivate();
}

std::string cycle(std::string_view first) {
  auto samples = "[" + std::string(first);
  for (unsigned i = 1; i < 256; ++i) {
    samples += ",0";
  }
  return samples + "]";
}

void live_table() {
  using namespace knf;
  session project(device::voice);
  const auto file = preset_file("estuary");
  CHECK(project.load(file));
  CHECK(project.activate(48000));
  auto window = std::make_unique<editor::connection>(project);
  window->receive("ready");
  window->display(48000);

  auto& player = project.begin_block().player();
  const auto& source = player.current()->settings().parts.front().sources.front().module;
  const auto id = source.id;
  const auto original = source.drawing;
  CHECK(project.revise(file, {.reuse = true}));
  auto& perf = project.begin_block();
  const auto& loaded = player.current()->find(id)->drawing;
  CHECK(
      drawing_as<wavetable>(loaded).at(0).first == drawing_as<wavetable>(original).at(0).first
  );

  const auto update = [&](std::string_view phase) {
    const auto request = R"({"type":"panel","changes":[{"kind":"table","target":)" +
                         std::to_string(id) + R"(,"drawing":[{"at":0,"samples":)" + cycle("1") +
                         R"(},{"at":1,"samples":)" + cycle(phase) + "}]}]}";
    CHECK(window->receive(request) == editor::result::sent);
  };

  // the second edit departs from the first offer, even before either
  // queued drawing reaches the audio thread.
  update("0");
  const auto first = *project.last_table(id, stroke::shared);
  update("-1");
  const auto& next = drawing_as<wavetable>(*project.last_table(id, stroke::shared));
  CHECK(next.at(0).first == drawing_as<wavetable>(first).at(0).first);
  CHECK(next.at(1).first != drawing_as<wavetable>(first).at(1).first);

  gestures host;
  in_audio_callback = true;
  window->consume(perf, host);
  in_audio_callback = false;
  CHECK(drawing_as<wavetable>(loaded).at(1).first == next.at(1).first);

  std::array<wavetable::point, 1> points{};
  const std::array rows{wavetable::row{0, points}};
  drawing_data recipe =
      std::make_shared<const wavetable::preparation>(rows, table_mode::linear);
  CHECK(!player.replace_drawing(id, stroke::shared, recipe));
  project.deactivate();
}

void audition_drawings() {
  using namespace knf;
  using editor::result;
  session project(device::voice);
  auto window = std::make_unique<editor::connection>(project);
  const auto file = preset_file("estuary");
  CHECK(project.load(file) && project.activate(48000));
  window->receive("ready");
  window->display(48000);

  gestures sink;
  auto& player = project.begin_block().player();
  const auto* original = player.current();
  const auto id = original->settings().parts.front().sources.front().module.id;
  const auto macro = project.current().find(101)->node;
  const auto saved = project.current().save();
  const auto base = *project.last_table(id, stroke::shared);
  const auto& table = drawing_as<wavetable>(base);
  const auto visible = [&]() -> const wavetable& {
    return drawing_as<wavetable>(player.current()->find(id)->drawing);
  };
  const auto consume = [&] {
    std::array<float, 128> left, right;
    in_audio_callback = true;
    window->consume(project.begin_block(), sink);
    player.render(left, right);
    in_audio_callback = false;
  };

  const auto adjust = [&](int level, std::string extra = "") {
    const auto wave = R"({"kind":"table","local":0,"target":)" + std::to_string(id) +
                      R"(,"drawing":[{"at":0,"samples":)" + cycle(std::to_string(level)) +
                      "}]}";
    return window->receive(
        R"({"type":"audition","changes":[)" + value_change(project.current(), 58) + "," + wave +
        extra + "]}"
    );
  };
  const auto audition = R"({"type":"audition","file":)" + file + "}";
  const auto cancel = R"({"type":"audition"})";
  player.note_on({11, 55, 97});
  CHECK(window->receive(audition) == result::sent);
  consume();
  const auto* candidate = player.current();
  CHECK(candidate != original && player.inspect().count == 1);
  const auto start = player.inspect().current->start;
  const auto* initial = &visible();
  CHECK(
      adjust(1, R"(,{"target":4,"kind":"take","drawing":{"id":"asset"}})") == result::invalid
  );
  consume();
  CHECK(&visible() == initial);

  // exchange enough live drawings to retire a fade history while the key is held.
  wavetable::point frame{0, wavetable::cycle(256)};
  const std::array rows{wavetable::row{0, std::span(&frame, 1)}};
  for (int level : {1, -1, 1}) {
    frame.samples[0] = float(level);
    CHECK(adjust(level) == result::sent);
    CHECK(&drawing_as<wavetable>(*project.last_table(id, stroke::shared)) == &table);
    consume();
    const auto state = player.inspect();
    CHECK(player.current() == candidate && state.count == 1 && state.current->start == start);
    CHECK(visible().matches(rows, table_mode::linear));
    CHECK(candidate->find(macro)->base.value() == 58);
  }
  CHECK(window->receive(cancel) == result::sent && adjust(0) == result::sent);
  consume();
  CHECK(player.current() == original && &visible() == &table);
  CHECK(!sink.count && project.current().save() == saved);

  const auto whole = R"({"type":"audition","whole":true,"file":)" + file + "}";
  CHECK(window->receive(whole) == result::sent);
  consume();
  const auto* frozen = &visible();
  CHECK(adjust(0) == result::sent);
  consume();
  CHECK(&visible() == frozen);
  CHECK(window->receive(cancel) == result::sent);

  // a new revision invalidates both queued messages. a fresh preview can
  // still edit a table that has no counterpart in the replacement sound.
  CHECK(window->receive(audition) == result::sent && adjust(0) == result::sent);
  const auto replacement = preset_file("bass");
  CHECK(project.revise(replacement));
  consume();
  CHECK(!project.last_table(id, stroke::shared));
  const auto* next = player.current();
  CHECK(next->settings().parts.front().sources.front().module.kind() == module_kind::osc);
  CHECK(window->receive(audition) == result::sent && adjust(1) == result::sent);
  consume();
  CHECK(visible().matches(rows, table_mode::linear));
  CHECK(window->receive(cancel) == result::sent);
  consume();
  CHECK(player.current() == next && project.current().save() == replacement);
  project.deactivate();
}

void borrowed_cycles() {
  using namespace knf;
  using editor::result;
  session project(device::voice);
  editor::connection window(project);
  const auto original = preset_file("estuary");
  CHECK(project.load(original));
  CHECK(project.activate(48000));
  window.receive("ready");
  const auto opened = window.display(48000);

  auto& live = project.begin_block();
  const auto& parts = live.player().current()->settings().parts;
  const auto target = parts.front().sources.front().module.id;

  auto file = original;
  unsigned total = 0;
  constexpr std::string_view key = R"("samples":)";
  for (auto i = file.find(key); i != file.npos; i = file.find(key, i + 1)) {
    const auto first = i + key.size();
    file.replace(first, file.find(']', first) - first + 1, std::to_string(++total));
  }
  CHECK(total > 1 && opened.find(R"("waveCount":)" + std::to_string(total)) != opened.npos);
  CHECK(knf::document::validate(file));

  const auto save = [&](const std::string& patch) {
    return window.receive(R"({"type":"remember","waves":[],"file":)" + patch + "}");
  };
  CHECK(save(file) == result::changed);
  auto edited = file;
  edited.replace(file.find(key) + key.size(), 1, "81");
  CHECK(save(edited) == result::invalid);

  const auto samples = cycle("0.123456789012345");
  const auto frame = [&](unsigned id) {
    return R"({"kind":"table","target":)" + std::to_string(target) +
           R"(,"drawing":[{"at":0,"samples":)" + std::to_string(id) + "}]}";
  };
  const auto panel = [&](unsigned id) {
    return window.receive(
        R"({"type":"panel","waves":[[)" + std::to_string(id) + "," + samples +
        R"(]],"changes":[)" + frame(81) + "]}"
    );
  };
  CHECK(panel(1) == result::invalid);
  CHECK(panel(81) == result::sent);
  CHECK(panel(82) == result::invalid);
  gestures host;
  in_audio_callback = true;
  window.consume(live, host);
  in_audio_callback = false;

  // audition a new period and return to the uncommitted stroke. neither
  // packet may change which rows can be used in the next save.
  const auto trial = R"({"type":"audition","waves":[[82,)" + cycle("-1") + R"(]],"changes":[)" +
                     frame(82) + R"(],"restore":[)";
  CHECK(window.receive(trial + frame(83) + "]}") == result::invalid);
  CHECK(window.receive(trial + frame(81) + "]}") == result::sent);
  const auto current = [&] {
    in_audio_callback = true;
    window.consume(live, host);
    in_audio_callback = false;
    return drawing_as<wavetable>(live.player().current()->find(target)->drawing).at(0).first;
  };
  const auto base =
      drawing_as<wavetable>(*project.last_table(target, stroke::shared)).at(0).first;
  CHECK(current() != base);
  CHECK(window.receive(R"({"type":"audition"})") == result::sent);
  CHECK(current() == base);
  CHECK(drawing_as<wavetable>(*project.last_table(target, stroke::shared)).at(0).first == base);

  // a graph preview can still borrow the saved table.
  CHECK(
      window.receive(R"({"type":"audition","reuse":true,"waves":[],"file":)" + file + "}") ==
      result::sent
  );
  CHECK(window.receive(R"({"type":"audition"})") == result::sent);
  window.consume(live, host);
  CHECK(save(edited) == result::changed);
  CHECK(save(file) == result::invalid);

  const auto pair =
      R"({"format":"KNF A/B","version":1,"active":1,"sides":[)" + edited + "," + edited + "]}";
  CHECK(
      window.receive(R"({"type":"program","reuse":true,"waves":[],"file":)" + pair + "}") ==
      result::loaded
  );
  project.begin_block();
  project.deactivate();
  CHECK(project.activate(44100));
  project.remember_view(R"({"layout":"Rack"})");
  CHECK(project.begin_block().set(1, -12.25));
  const auto bytes = project.current().save();
  CHECK(!knf::document::validate(bytes));
  CHECK(bytes.find(R"("layout":"Rack")") != bytes.npos);
  CHECK(bytes.find(samples) != bytes.npos && bytes.rfind(samples) != bytes.find(samples));
  CHECK(project.load(bytes));
  CHECK(project.current().save() == bytes);
  CHECK(project.current().find(1)->read() == -12.25);
  project.deactivate();
}

void automation_while_editing() {
  session project(device::voice);
  const auto original = preset_file("undertow");
  CHECK(project.load(original));
  CHECK(project.activate(48000));

  auto window = std::make_unique<editor::connection>(project);
  window->receive("ready");
  window->display(48000);

  auto& output = project.begin_block();
  const auto node = project.current().find(101)->node;
  const auto level = project.current().find(1)->node;
  const auto baseline = project.current().find(101)->current().value;

  // the editor's last poll was before the DAW started writing both controls.
  auto file = original;
  file.replace(file.find("Travel"), 6, "Distance");
  const auto revise = R"({"type":"program","follow":[[)" + std::to_string(node) +
                      R"(,"value"],[)" + std::to_string(level) + R"(,"level"]],"file":)" +
                      file + "}";
  CHECK(output.set(101, 68.25));
  CHECK(output.set(1, -9.75));
  CHECK(window->receive(revise) == editor::result::loaded);
  CHECK(project.current().find(101)->label == "Distance [1]");
  CHECK(project.current().find(101)->current().value == 68.25);

  // a second edit can supersede the offer before either graph is adopted.
  // the host still needs the gesture, without rolling back its more recent write.
  gestures host;
  CHECK(window->receive(panel(project.current(), 42.5)) == editor::result::sent);
  CHECK(window->receive("finish") == editor::result::sent);
  CHECK(window->receive(revise) == editor::result::loaded);
  in_audio_callback = true;
  CHECK(output.set(101, 81.75));
  window->consume(project.begin_block(), host);
  in_audio_callback = false;
  CHECK(host.count == 1 && !host.active && host.last == 42.5);
  const auto* graph = output.player().current();
  CHECK(graph->find(node)->base.value() == 81.75);
  CHECK(graph->settings().output.base.level() == -9.75);

  const auto saved = sound::open(device::voice, project.current().save());
  CHECK(saved && saved->find(101)->current().value == 81.75);
  CHECK(saved->find(1)->current().value == -9.75);

  // a deliberate replacement can reuse IDs without inheriting values or gestures.
  CHECK(window->receive(panel(project.current(), 77)) == editor::result::sent);
  CHECK(
      window->receive(R"({"type":"program","file":)" + original + "}") == editor::result::loaded
  );
  CHECK(output.set(101, 33));
  window->consume(project.begin_block(), host);
  CHECK(host.count == 1 && !host.active);
  CHECK(project.current().find(101)->current().value == baseline);
  CHECK(output.player().current()->find(node)->base.value() == baseline);
  project.deactivate();
}

void assigned_controls() {
  // two controls on the same filter must keep independent cells as the host
  // writes percentages and the editor reads and writes physical values.
  session project(device::voice);
  const auto file = fixture::published("skein", R"("n4.cut","n4.q")");
  CHECK(project.load(file));
  CHECK(project.activate(48000));

  auto window = std::make_unique<editor::connection>(project);
  window->receive("ready");
  window->display(48000);
  auto& output = project.begin_block();
  in_audio_callback = true;
  CHECK(output.set(101, 50));
  CHECK(output.set(102, 30));
  in_audio_callback = false;
  const auto& filter = output.player().current()->find(4)->base;
  CHECK(std::abs(filter.cut() - std::sqrt(20. * 20000.)) < 1e-9);
  CHECK(filter.q() == 30);

  gestures host;
  CHECK(window->receive(panel(project.current(), 2000)) == editor::result::sent);
  CHECK(window->receive("finish") == editor::result::sent);
  in_audio_callback = true;
  window->consume(project.begin_block(), host);
  in_audio_callback = false;
  CHECK(host.count == 1 && !host.active);
  CHECK(std::abs(host.last - 200. / 3) < 1e-9);
  CHECK(filter.cut() == 2000 && filter.q() == 30);
  const auto saved = sound::open(device::voice, project.current().save());
  CHECK(saved && saved->find(101)->read() == 2000 && saved->find(102)->read() == 30);

  // even when an edit requests continuity, a reassignment takes its new value.
  revision_options edit;
  edit.follow.set();
  CHECK(project.revise(fixture::published("skein", R"("n4.q","n9.playback")"), edit));
  CHECK(project.current().find(101)->read() == 23);
  CHECK(project.current().find(101)->label == "Slot 1 · Chords · Felt · Reso");
  auto& revised = project.begin_block();
  CHECK(revised.set(102, 49) && project.current().find(102)->read() == 0);
  CHECK(revised.set(102, 50) && project.current().find(102)->read() == 1);
  project.deactivate();
}

void last_value_during_block() {
  // model a drag and a structural edit arriving just after the reader
  // takes its batch. the rest of that batch must leave the newer cell alone.
  struct interleaved : gestures {
    editor::connection* window{};
    std::string last_edit, revise;

    void value(unsigned id, double next) noexcept override {
      gestures::value(id, next);
      if (count == 1) {
        CHECK(window->receive(last_edit) == editor::result::sent);
        CHECK(window->receive("finish") == editor::result::sent);
        CHECK(window->receive(revise) == editor::result::loaded);
      }
    }
  } host;

  session project(device::voice);
  const auto file = preset_file("undertow");
  CHECK(project.load(file));
  CHECK(project.activate(48000));
  const auto node = project.current().find(101)->node;

  auto window = std::make_unique<editor::connection>(project);
  window->receive("ready");
  window->display(48000);
  host.window = window.get();
  host.last_edit = panel(project.current(), 42.5);
  host.revise = R"({"type":"program","follow":[[)" + std::to_string(node) +
                R"(,"value"]],"file":)" + file + "}";

  CHECK(window->receive(panel(project.current(), 21)) == editor::result::sent);
  CHECK(window->receive(panel(project.current(), 22)) == editor::result::sent);
  window->consume(project.begin_block(), host);
  CHECK(host.active && host.count == 2 && host.last == 22);

  in_audio_callback = true;
  auto& output = project.begin_block();
  window->consume(output, host);
  in_audio_callback = false;

  CHECK(!host.active && host.count == 3 && host.last == 42.5);
  CHECK(output.player().current()->find(node)->base.value() == 42.5);
  CHECK(project.current().find(101)->read() == 42.5);
  project.deactivate();
}

void queued_splits() {
  const auto original = preset_file("swerve");
  const auto layers = preset_file("crowded");
  const auto other = preset_file("crosswind");

  struct edit {
    const std::string& file;
    std::vector<knf::player::phase_copy> phases{};
    bool play_block{};
  };

  auto play = [&](std::initializer_list<edit> edits) {
    session project(device::voice);
    CHECK(project.load(original));
    CHECK(project.activate(48000));
    auto& voice = project.begin_block();
    voice.play(voice.keys.midi(0x90, 53, 99));
    std::array<float, 1021> left, right;
    voice.player().render(left, right);

    for (const auto& change : edits) {
      revision_options options{.phases = change.phases};
      options.follow.set();
      CHECK(project.revise(change.file, std::move(options)));
      if (change.play_block) {
        project.begin_block().player().render(left, right);
      }
    }

    in_audio_callback = true;
    CHECK(voice.set(1, -9.75));
    project.begin_block();
    CHECK(voice.player().current()->settings().output.base.level() == -9.75);
    voice.player().render(left, right);
    voice.play(voice.keys.midi(0x80, 53, 0));
    const auto state = voice.player().inspect();
    CHECK(state.count == 1 && state.current->playing.gate == state.now);
    in_audio_callback = false;
    return std::pair{left, right};
  };

  // Copy the phase of the sounding string to two detuned oscillators.
  const edit split{layers, {{42, 9}}};
  const edit again{layers, {{66, 42}}};
  const edit both{layers, {{42, 9}, {66, 9}}};
  const auto unsplit = play({{layers}});
  CHECK(play({split}) != unsplit);
  CHECK(play({split, {layers}}) == play({split}));
  CHECK(play({split, again, {layers}}) == play({both}));

  // once the detuned oscillator has sounded, keep its independent phase.
  const edit sounding{layers, split.phases, true};
  CHECK(play({sounding, {layers}}) == play({sounding}));

  // undo forgets the split. crosswind uses the same destination for a noise field.
  CHECK(play({split, {original}, {layers}}) == unsplit);
  CHECK(play({split, {other}}) == play({{other}}));
}

void session_edits() {
  using editor::result;
  session project(device::voice);
  auto window = std::make_unique<editor::connection>(project);
  const auto file = preset_file("undertow");
  CHECK(project.load(file));
  CHECK(project.activate(48000, window->listener()));
  CHECK(window->receive("ready") == result::ready);
  CHECK(window->display(48000).find("Undertow") != std::string::npos);

  const auto stamp = project.current().identity();
  CHECK(window->receive(R"({"type":"view","state":[]})") == result::invalid);
  CHECK(window->receive(R"({"type":"view","state":{"layout":"Desk"}})") == result::ignored);
  const auto desk = project.current().save();
  CHECK(desk.find(R"("view":{"layout":"Desk"})") != std::string::npos);
  CHECK(sound::open(device::voice, desk));
  CHECK(window->receive(R"({"type":"view","state":{"layout":"Time"}})") == result::ignored);
  CHECK(project.current().identity().revision == stamp.revision);
  CHECK(project.current().save().find(R"("view":{"layout":"Time"})") != std::string::npos);

  gestures recorded;
  auto& output = project.begin_block();
  output.play(output.keys.midi(0x90, 32, 104));
  CHECK(
      window->receive(R"({"type":"on","handle":1500000001,"key":32,"v":120})") == result::sent
  );
  auto edit = [&](double x) { return window->receive(panel(project.current(), x)); };
  CHECK(edit(15) == result::sent && edit(42.5) == result::sent);
  window->consume(output, recorded);
  CHECK(recorded.active && recorded.count == 2 && recorded.last == 42.5);
  CHECK(output.player().inspect().count == 2);

  std::array<float, 127> l, r;
  for (unsigned i = 0; i < 10; ++i) {
    output.player().render(l, r);
    window->capture(output.player(), 48000, l, r);
  }
  CHECK(window->display(48000).find("\"status\"") != std::string::npos);
  CHECK(window->receive("finish") == result::sent);
  CHECK(window->receive(R"({"type":"remember","file":)" + file + "}") == result::changed);
  CHECK(window->receive(R"({"type":"remember","file":{}})") == result::invalid);
  CHECK(project.current().save().find(R"("view":{"layout":"Time"})") == std::string::npos);
  window->consume(output, recorded);
  CHECK(!recorded.active && recorded.count == 2);
  auto restored = sound::open(device::voice, project.current().save());
  CHECK(restored && restored->find(101)->current().value == 42.5);

  const auto saved = project.current().save();
  const auto id = output.player().current()->settings().parts.front().settings.id;
  auto powered = [&] { return output.player().current()->find(id)->base.on(); };
  const bool was_on = powered();
  const auto compare = R"({"type":"comparePower","id":)" + std::to_string(id) + "}";
  CHECK(window->receive(compare) == result::sent);
  window->consume(output, recorded);
  CHECK(powered() != was_on);
  CHECK(!recorded.active && recorded.count == 2);
  CHECK(saved == project.current().save());

  // closing the editor lifts its own press. the track still owns its note.
  window->close();
  window->consume(output, recorded);
  CHECK(powered() == was_on);
  for (unsigned i = 0; i < 200; ++i) {
    output.player().render(l, r);
  }
  const auto* track = output.player().inspect().current;
  CHECK(track && track->playing.gate == knf::player::indefinite);
  CHECK(output.keys.release({}).size() == 1);
  CHECK(window->display(48000).empty());
  CHECK(edit(70) == result::ignored);

  // a stale control must not land on the next preset, even if the slot matches.
  CHECK(window->receive("ready") == result::ready);
  window->display(48000);
  CHECK(edit(1) == result::sent);
  CHECK(project.load(preset_file("bass")));
  CHECK(edit(2) == result::ignored);
  auto before = project.current().find(101)->current().value;
  window->consume(project.begin_block(), recorded);
  CHECK(project.current().find(101)->current().value == before && recorded.count == 2);
  CHECK(window->display(48000).find(project.current().save()) != std::string::npos);
  CHECK(
      window->receive("opened " + std::to_string(project.current().identity().preset)) ==
      result::ignored
  );

  // the block has already taken the old revision when the next one fills the queue.
  output.play(output.keys.midi(0x90, 43, 98));
  CHECK(
      window->receive(R"({"type":"program","file":)" + preset_file("bass") + "}") ==
      result::loaded
  );
  CHECK(
      window->receive(R"({"type":"on","handle":1500000002,"key":71,"v":91})") == result::sent
  );
  bool full = false;
  for (unsigned i = 0; i < 4096 && !full; ++i) {
    full = edit(i % 100) == result::invalid;
  }
  CHECK(full);
  const auto accepted = project.current().find(101)->read();
  CHECK(edit(100) == result::invalid);
  CHECK(project.current().find(101)->read() == accepted);
  CHECK(window->receive(R"({"type":"off","handle":1500000002})") == result::invalid);

  in_audio_callback = true;
  window->consume(output, recorded);
  window->consume(project.begin_block(), recorded);
  for (unsigned i = 0; i < 200; ++i) {
    output.player().render(l, r);
  }
  in_audio_callback = false;

  const auto status = output.player().inspect();
  CHECK(status.count == 1 && status.current->playing.trigger.key == 43);
  CHECK(!recorded.active && recorded.count > 2);
  project.deactivate();
}

void replacement_during_poll() {
  using editor::result;
  const auto keys = preset_file("sunroom");
  const auto crowded = preset_file("crowded");
  session project(device::voice);
  editor::connection window(project);
  CHECK(project.load(keys));
  CHECK(project.activate(48000));
  CHECK(window.receive("ready") == result::ready);
  window.display(48000);

  const auto edit = panel(project.current(), 57);
  const auto save = R"({"type":"remember","file":)" + keys + "}";
  const auto preview = R"({"type":"audition","file":)" + keys + "}";
  const auto load = R"({"type":"program","restart":true,"file":)" + keys + "}";
  CHECK(window.receive("poll") == result::poll);
  CHECK(project.load(crowded));

  // a reply can still be in transit while the old editor finishes a gesture.
  const auto reply = window.display(48000);
  CHECK(window.receive(save) == result::ignored);
  CHECK(window.receive(edit) == result::ignored);
  CHECK(window.receive(preview) == result::ignored);
  CHECK(window.receive(load) == result::ignored);
  CHECK(project.current().save() == crowded);
  CHECK(project.begin_block().player().current()->settings().parts.size() == 12);

  const auto replaced = std::to_string(project.current().identity().preset);
  CHECK(reply.find(R"("replacement":)" + replaced) != std::string::npos);
  CHECK(project.load(preset_file("bass")));
  const auto current = std::to_string(project.current().identity().preset);
  CHECK(window.display(48000).find(R"("replacement":)" + current) != std::string::npos);
  CHECK(window.receive("opened " + replaced) == result::ignored);
  CHECK(window.receive(edit) == result::ignored);

  // a local preset choice and its next edit need no host round trip.
  CHECK(window.receive("opened " + current) == result::ignored);
  CHECK(window.receive(load) == result::loaded);
  CHECK(window.receive(edit) == result::sent);
  CHECK(window.receive(save) == result::changed);
  CHECK(project.current().find(101)->read() == 57);
  CHECK(window.display(48000).find(R"("file":)") == std::string::npos);
}

void compare_settings() {
  using editor::result;
  session project(device::voice);
  editor::connection window(project);
  gestures sink;
  CHECK(project.load(preset_file("bass")) && project.activate(48000));
  CHECK(window.receive("ready") == result::ready);
  window.display(48000);

  auto& live = project.begin_block();
  auto& player = live.player();
  player.note_on({12, 51, 91});
  const auto saved = project.current().save();
  const auto* original = player.current();
  const auto& source = original->settings().parts.front().sources.front().module;
  const auto level = source.base.level();
  const auto index = port(source.kind(), "level") - ports(source.kind()).data();
  const auto start = player.inspect().current->start;
  const auto macro = project.current().find(101);

  const auto set_level = [&](double value) {
    return R"({"local":0,"target":)" + std::to_string(source.id) + R"(,"index":)" +
           std::to_string(index) + R"(,"value":)" + std::to_string(value) + "}";
  };
  const auto hear = [&](double value) {
    const auto& sound = project.current();
    const auto packet = R"({"type":"audition","changes":[)" + set_level(value) + "," +
                        value_change(sound, 3) + R"(],"restore":[)" + set_level(level) + "," +
                        value_change(sound, macro->read()) + "]}";
    CHECK(window.receive(packet) == result::sent);
  };
  const auto consume = [&] {
    in_audio_callback = true;
    window.consume(project.begin_block(), sink);
    in_audio_callback = false;
    CHECK(!sink.count && player.inspect().current->start == start);
  };

  hear(17);
  consume();
  CHECK(player.current() == original && source.base.level() == 17);
  CHECK(project.current().save() == saved);

  // a larger comparison borrows the unedited graph.
  hear(23);
  CHECK(
      window.receive(R"({"type":"audition","file":)" + preset_file("sunroom") + "}") ==
      result::sent
  );
  consume();
  CHECK(player.current() != original);
  CHECK(window.receive(R"({"type":"audition"})") == result::sent);
  consume();
  CHECK(player.current() == original && source.base.level() == level);

  hear(39);
  consume();
  CHECK(source.base.level() == 39);
  CHECK(live.set(101, 37.5));
  window.close();
  consume();
  CHECK(source.base.level() == level);
  CHECK(player.current()->find(macro->node)->base.value() == 37.5);
}

void compare_drawings() {
  using namespace knf;
  using editor::result;
  session project(device::drum);
  editor::connection window(project);
  gestures sink;
  const auto file = preset_file("tabletop");
  CHECK(project.load(file) && project.activate(48000));
  CHECK(window.receive("ready") == result::ready);
  window.display(48000);

  auto& live = project.begin_block();
  const auto* original = live.player().current();
  const auto& roll = *original->find(5);
  const auto& lid = *original->find(17);
  const auto first = [&] { return drawing_as<repeat_grid>(roll.drawing).front().action; };
  const auto compare = [&](const std::string& edits, const std::string& restore) {
    return window.receive(
        R"({"type":"audition","changes":[)" + edits + R"(],"restore":[)" + restore + "]}"
    );
  };
  const auto consume = [&] {
    in_audio_callback = true;
    window.consume(project.begin_block(), sink);
    in_audio_callback = false;
    CHECK(live.player().current() == original && !sink.count);
    CHECK(project.current().save() == file);
  };

  const auto begin = file.find('[', file.find(R"("grid":)"));
  const auto grid = file.substr(begin, file.find(']', begin) - begin + 1);
  const auto rhythm = R"({"target":5,"kind":"repeat","drawing":)" + grid + "}";
  auto hit = rhythm;
  hit.replace(hit.find("rest"), 4, "hit");
  CHECK(compare(hit, R"({"target":5,"kind":"repeat","drawing":[]})") == result::invalid);
  CHECK(compare(hit, R"({"target":5,"kind":"take","drawing":{}})") == result::invalid);
  consume();
  CHECK(first() == articulation::rest);

  CHECK(compare(hit, rhythm) == result::sent);
  consume();
  CHECK(first() == articulation::hit);

  // switching candidates restores the rhythm and introduces a local override.
  const auto strike = R"({"target":17,"local":2,"kind":"body","drawing":[1,0,0,0,0,0,0,0]},
                         {"target":17,"local":2,"index":0,"value":0})";
  const auto inherit = R"({"target":17,"local":2,"kind":"body","drawing":null},
                          {"target":17,"local":2,"index":0,"value":null})";
  CHECK(compare(rhythm + "," + strike, inherit) == result::sent);
  consume();
  CHECK(first() == articulation::rest);
  CHECK(drawing_as<mode_shape>(lid.shape(stroke::alternate)).levels.front() == 1);
  CHECK(lid.stored(0, stroke::alternate) == 0);
  window.close();
  consume();
  CHECK(&lid.shape(stroke::alternate) == &lid.drawing);
  CHECK(!lid.stored(0, stroke::alternate));
}

void audition() {
  using editor::result;
  session project(device::voice);
  editor::connection window(project);
  gestures sink;
  CHECK(project.load(preset_file("bass")));
  CHECK(project.activate(48000));
  CHECK(window.receive("ready") == result::ready);
  window.display(48000);

  auto& live = project.begin_block();
  auto& player = live.player();
  const auto before = project.current().save();
  const auto original = player.current();
  player.note_on({12, 51, 91});
  const auto play = [&](std::string_view key) {
    const auto packet = R"({"type":"audition","file":)" + preset_file(key) + "}";
    return window.receive(packet);
  };
  const auto consume = [&] {
    in_audio_callback = true;
    window.consume(project.begin_block(), sink);
    in_audio_callback = false;
  };

  CHECK(play("kit") == result::invalid);
  CHECK(play("undertow") == result::invalid);
  CHECK(play("sunroom") == result::sent);
  CHECK(player.current() == original);
  consume();
  CHECK(player.current() != original && player.inspect().count == 1);
  CHECK(project.current().save() == before);
  CHECK(live.set(101, 27.25));
  const auto automated = project.current().save();

  CHECK(play("luma") == result::sent);
  consume();
  const auto macro = project.current().find(101)->node;
  CHECK(player.current()->find(macro)->base.value() == 27.25);
  // A drag can move a bound control in the audition. It must never open
  // a host gesture or write through to the retained parameter.
  const auto scrub = panel(project.current(), 58, "audition");
  const auto candidate = player.current();
  CHECK(window.receive(scrub) == result::sent);
  consume();
  CHECK(player.current() == candidate && player.current()->find(macro)->base.value() == 58);
  CHECK(!sink.count && project.current().save() == automated);
  CHECK(window.receive(R"({"type":"audition"})") == result::sent);
  CHECK(window.receive(scrub) == result::sent);
  consume();
  CHECK(player.current() == original);
  CHECK(player.current()->find(macro)->base.value() == 27.25);
  CHECK(player.inspect().count == 1 && project.current().save() == automated);

  CHECK(play("sunroom") == result::sent);
  consume();
  window.close();
  consume();
  CHECK(player.current() == original && player.inspect().count == 1);
  CHECK(!sink.count && project.current().save() == automated);

  // a whole sound owns its macro meanings. hearing it must not redirect
  // host automation, even when two unrelated controls use the same ID.
  CHECK(window.receive("ready") == result::ready);
  window.display(48000);
  const auto listen = [&](std::string_view key) {
    const auto packet = R"({"type":"audition","whole":true,"file":)" + preset_file(key) + "}";
    return window.receive(packet);
  };
  CHECK(listen("kit") == result::invalid);
  CHECK(listen("undertow") == result::sent);
  consume();
  CHECK(player.current()->settings().output.base.level() == 0);
  CHECK(live.set(101, 11) && live.set(1, -9.5));
  CHECK(listen("sunroom") == result::sent);
  consume();
  const auto bloom = player.current()->find(macro)->base.value();
  CHECK(bloom != 11 && live.set(101, 71));
  CHECK(player.current()->find(macro)->base.value() == bloom);
  CHECK(player.current()->settings().output.base.level() != -9.5);
  CHECK(window.receive(R"({"type":"audition"})") == result::sent);
  consume();
  CHECK(player.current() == original && player.inspect().count == 1);
  CHECK(player.current()->find(macro)->base.value() == 71);
  CHECK(player.current()->settings().output.base.level() == -9.5);
  const auto kept = sound::open(device::voice, project.current().save());
  CHECK(kept && kept->find(101)->node == macro && kept->find(101)->current().value == 71);
  window.close();

  // the queued audition cannot replace a more recent edit of the same patch.
  CHECK(window.receive("ready") == result::ready);
  window.display(48000);
  CHECK(play("sunroom") == result::sent);
  const auto next = preset_file("relay");
  CHECK(project.revise(next));
  consume();
  CHECK(project.current().save() == next);
  CHECK(!player.current()->settings().parts.front().sources.empty());
  CHECK(player.current()->settings().parts.back().rule);
  project.deactivate();
}

void solo_parts() {
  using editor::result;
  const auto render = [](std::string_view command) {
    session project(device::voice);
    auto window = std::make_unique<editor::connection>(project);
    CHECK(project.load(preset_file("crowded")));
    CHECK(project.activate(48000, window->listener()));
    CHECK(window->receive("ready") == result::ready);
    window->display(48000);
    auto& output = project.begin_block();
    if (command.empty()) {
      output.player().solo(knf::player::solo_selection{{89, 98, 107}});
    } else {
      CHECK(window->receive(command) == result::sent);
    }
    CHECK(
        window->receive(R"({"type":"on","handle":1500000001,"key":57,"v":112})") == result::sent
    );

    gestures host;
    std::array<float, 3072> left{}, right{};
    in_audio_callback = true;
    window->consume(output, host);
    // the last layer waits 216 ms before sounding.
    for (unsigned block = 0; block < 5; ++block) {
      output.player().render(left, right);
    }
    in_audio_callback = false;
    return left;
  };

  const auto right = render(R"({"type":"solo","id":[89,98,107]})");
  CHECK(right == render({}));
  CHECK(right != render(R"({"type":"solo","id":89})"));
  CHECK(right != render(R"({"type":"solo","id":0})"));
}

void listen_to_a_strike() {
  using editor::result;
  const auto render = [](std::string_view command) {
    session project(device::drum);
    auto window = std::make_unique<editor::connection>(project);
    CHECK(project.load(preset_file("rivet")));
    CHECK(project.activate(48000, window->listener()));
    CHECK(window->receive("ready") == result::ready);
    window->display(48000);

    auto& output = project.begin_block();
    if (command.empty()) {
      // listen to the second beater contact at the bell's second pickup.
      output.player().listen(7, 3, 0., {6, 2});
    } else {
      CHECK(window->receive(command) == result::sent);
    }
    const auto hit =
        R"({"type":"on","handle":1500000001,"key":51,"pad":1,"v":112,"whenIdle":true})";
    CHECK(window->receive(hit) == result::sent);

    gestures host;
    std::array<float, 1536> left{}, right{};
    in_audio_callback = true;
    window->consume(output, host);
    output.player().render(left, right);
    in_audio_callback = false;
    return left;
  };

  const auto heard = render(R"({"type":"listen","id":7,"outlet":3,"hand":6,"mask":2})");
  CHECK(heard == render({}));
  CHECK(heard != render(R"({"type":"listen","id":7,"outlet":3})"));
}

void observed_insert() {
  using editor::result;
  session project(device::voice);
  auto window = std::make_unique<editor::connection>(project);
  CHECK(project.load(preset_file("soot")));
  CHECK(project.activate(48000, window->listener()));
  CHECK(window->receive("ready") == result::ready);
  window->display(48000);

  auto& output = project.begin_block();
  output.play(output.keys.midi(0x90, 45, 115));
  auto& synth = output.player();
  const auto render = [&] {
    std::array<float, 127> l, r;
    in_audio_callback = true;
    synth.render(l, r);
    window->capture(synth, 48000, l, r);
    in_audio_callback = false;
  };
  CHECK(window->receive(R"({"type":"focus","first":4,"last":4})") == result::ignored);
  render();
  CHECK(synth.trace().range().first == 4);
  window->display(48000);
  render();
  CHECK(
      window->display(48000).find(R"("spectrum":{"first":4,"last":4,"input":[)") !=
      std::string::npos
  );

  window->show(false);
  render();
  CHECK(!synth.trace().range().first);
}

void record_output() {
  session project(device::voice);
  editor::connection window(project);
  CHECK(project.load(preset_file("luma")));
  CHECK(project.activate(48000));
  window.receive("ready");
  window.display(48000);
  auto& synth = project.begin_block().player();
  const std::array left{.5f, -.75f}, right{0.f, .5f};
  auto play = [&] {
    in_audio_callback = true;
    window.capture(synth, 48000, left, right);
    in_audio_callback = false;
  };
  play();
  CHECK(
      window.receive(R"({"type":"capture","id":6,"rate":48000,"recent":true})") ==
      editor::result::sent
  );
  CHECK(
      window.display(48000).find(R"("id":6,"done":true,"samples":[0.25,-0.125])") !=
      std::string::npos
  );
  CHECK(window.receive(R"({"type":"capture","id":7,"rate":48000})") == editor::result::sent);
  play();
  play();
  const auto first = window.display(48000);
  CHECK(
      first.find(R"("id":7,"done":false,"samples":[0.25,-0.125,0.25,-0.125])") !=
      std::string::npos
  );
  play();
  window.receive(R"({"type":"capture","id":7})");
  play();
  CHECK(
      window.display(48000).find(R"("done":true,"samples":[0.25,-0.125])") != std::string::npos
  );
  CHECK(window.display(48000).find("capture") == std::string::npos);
  window.receive(R"({"type":"capture","id":8,"rate":48000})");
  window.receive(R"({"type":"capture","id":8})");
  CHECK(window.display(48000).find(R"("done":true,"samples":[])") != std::string::npos);
  window.receive(R"({"type":"capture","id":9,"rate":48000})");
  play();
  window.show(false);
  window.show(true);
  CHECK(window.display(48000).find("capture") == std::string::npos);
  window.receive(R"({"type":"capture","id":10,"rate":48000,"recent":true})");
  CHECK(window.display(48000).find(R"("id":10,"done":true,"samples":[])") != std::string::npos);
  project.deactivate();
}

void keep_cut() {
  session project(device::voice);
  editor::connection window(project);
  CHECK(project.load(preset_file("shutter")));
  CHECK(project.activate(96000));
  window.receive("ready");
  window.display(96000);
  auto& synth = project.begin_block().player();
  const auto input = synth.current()->settings().parts.front().sources.front().module.id;
  synth.loop(true);
  std::array<float, 128> left, right;
  for (unsigned i = 0; i < 300; ++i) {
    synth.render(left, right);
  }
  std::vector<float> expected(24384);
  CHECK(synth.held_audio(input, expected) == expected.size());
  editor::recorder capture;
  capture.start(1, 96000, true, input);
  CHECK(!capture.read().id);
  in_audio_callback = true;
  capture.append(96000, left, right, 0, &synth);
  in_audio_callback = false;
  const auto first = capture.read();
  CHECK(first.id == 1 && !first.done && first.frames.size() == 16384);
  CHECK(std::equal(first.frames.begin(), first.frames.end(), expected.begin()));
  synth.panic();
  capture.append(96000, left, right, 0, &synth);
  const auto rest = capture.read();
  CHECK(
      rest.id == 1 && rest.done && rest.frames.size() == expected.size() - first.frames.size()
  );
  CHECK(
      std::equal(rest.frames.begin(), rest.frames.end(), expected.begin() + first.frames.size())
  );
  capture.start(2, 96000, true, input);
  capture.append(96000, left, right, 0, &synth);
  const auto empty = capture.read();
  CHECK(empty.id == 2 && empty.done && empty.frames.empty());
  project.deactivate();
}

void recent_output() {
  constexpr unsigned rate = 8000;
  constexpr unsigned length = rate * knf::limits::recent_seconds;
  constexpr unsigned n = length * 3 + 225;
  editor::recorder recorder;
  recorder.watch(rate);
  std::vector<float> samples(n);
  for (unsigned i = 0; i < n; ++i) {
    samples[i] = float(i);
  }
  in_audio_callback = true;
  recorder.append(rate, samples, samples);
  in_audio_callback = false;
  for (unsigned pass = 1; pass <= 2; ++pass) {
    recorder.start(pass, rate, true);
    unsigned i = n - length;
    while (i < n) {
      const auto clip = recorder.read();
      CHECK(clip.id == pass && !clip.frames.empty());
      for (const auto x : clip.frames) {
        CHECK(x == float(i++));
      }
      CHECK(clip.done == (i == n));
      if (pass == 2) {
        recorder.append(rate, samples, samples);
      }
    }
  }
  // A new monitor can begin partway through the block. The full
  // history remains available after the player returns to the mix.
  const std::array last{.5f, .25f, .75f};
  recorder.append(rate, last, last, 2);
  recorder.start(4, rate, true);
  const auto tail = recorder.read();
  CHECK(tail.done && tail.frames.size() == 2);
  CHECK(tail.frames.front() == .25f && tail.frames.back() == .75f);
  recorder.append(rate, last, last, 0);
  recorder.start(5, rate, true);
  CHECK(recorder.read().frames.empty());
  recorder.append(rate, last, last);
  recorder.start(6, rate, true);
  CHECK(recorder.read().frames.size() > last.size());
  recorder.watch(44100);
  recorder.start(3, 44100, true);
  CHECK(recorder.read().frames.empty());
}

void status_without_capture() {
  monitor meters;
  session project;
  CHECK(project.load(preset_file("crowded")));
  CHECK(project.activate(48000, &meters));
  auto& synth = project.begin_block().player();
  std::array<float, 256> left, right;

  in_audio_callback = true;
  synth.note_on({1, 60, 100});
  synth.render(left, right);
  const auto peak = synth.inspect().peak;
  CHECK(peak > 0);
  // status polling while the window is closed must leave the pending meter frame alone.
  for (unsigned i = 0; i < 4096; ++i) {
    const auto state = synth.inspect();
    CHECK(state.count == 1);
    CHECK(state.peak == peak);
  }
  const auto* display = meters.read(synth, 0, 48000);
  CHECK(display[6] == peak);
  CHECK(synth.inspect().peak == 0);
  in_audio_callback = false;
}

void cycle_packets() {
  using namespace knf;
  auto sound = fixture::simple_patch();
  auto& rule = sound.modulators.emplace_back(module_kind::repeat, 4);
  rule.base[param::length] = 1;
  rule.base[param::accent_length] = 3;
  rule.drawing = make_drawing(repeat_grid{});
  sound.parts.front().rule = rule.id;
  pattern phrase;
  phrase.clock.base[param::bpm] = 120;

  monitor meters;
  player::instrument synth(48000, &meters);
  synth.install(player::program::prepare(sound, phrase));
  std::array<float, 500> left, right;

  in_audio_callback = true;
  synth.note_on({1, 64});
  for (unsigned i = 0; i < 13; ++i) {
    synth.render(left, right);
  }
  synth.note_off(1);
  const auto* packet = meters.take_hits();
  in_audio_callback = false;

  // step zero stays visible through the entire one-step figure. markers
  // precede attacks and never repeat on a gate-only tick.
  constexpr auto width = report::strike_width;
  CHECK(packet && packet[0] == 1 + 7 * width);
  const auto record = [&](unsigned i) { return packet + 1 + width * i; };
  const auto marker = [&](unsigned i, unsigned sample, unsigned phase) {
    const auto* event = record(i);
    CHECK(event[0] == 4 && event[1] == rule.id && event[2] == sample);
    CHECK(std::abs(event[3] - sample / 24000.) < 1e-10 && event[4] == phase);
  };
  marker(0, 0, 1);
  CHECK(record(1)[0] == 1 && record(2)[0] == 2);
  CHECK(record(1)[7] == 0 && record(1)[11] == 0);
  marker(3, 6000, 3);
  CHECK(record(4)[0] == 1 && record(5)[0] == 2);
  CHECK(record(4)[7] == 0 && record(4)[11] == 1);
  marker(6, 6500, 0);
}

void hidden_editor() {
  using editor::result;
  session project(device::voice);
  auto window = std::make_unique<editor::connection>(project);
  CHECK(project.load(preset_file("bass")));
  CHECK(project.activate(48000, window->listener()));
  CHECK(window->receive("ready") == result::ready);
  window->display(48000);

  gestures host;
  auto& output = project.begin_block();
  auto& player = output.player();
  auto consume = [&] {
    in_audio_callback = true;
    window->consume(project.begin_block(), host);
    in_audio_callback = false;
  };
  const auto original = player.current();
  const auto trial = R"({"type":"audition","file":)" + preset_file("sunroom") + "}";
  const auto note = R"({"type":"on","handle":1500000001,"key":50,"v":90})";
  const auto loop = R"({"type":"loop","play":true})";
  output.play(output.keys.midi(0x90, 41, 100));
  CHECK(window->receive(panel(project.current(), 33)) == result::sent);
  CHECK(window->receive(trial) == result::sent);
  CHECK(window->receive(note) == result::sent);
  CHECK(window->receive(loop) == result::sent);
  consume();
  CHECK(player.current() != original && host.active && player.inspect().running);

  window->show(false);
  CHECK(window->receive(note) == result::ignored);
  CHECK(window->receive(trial) == result::ignored);
  CHECK(window->receive(loop) == result::ignored);
  consume();
  CHECK(player.current() == original && !host.active && !player.inspect().running);
  CHECK(output.keys.release({}).size() == 1);

  // a delayed edit still belongs to this document. a delayed note is stale.
  CHECK(window->receive(panel(project.current(), 44)) == result::sent);
  consume();
  CHECK(!host.active && host.last == 44);
  CHECK(window->display(48000).find("clearPreview") == std::string::npos);
  window->show(true);
  CHECK(window->receive(note) == result::ignored);
  const auto resumed = window->display(48000);
  CHECK(resumed.find("clearPreview") != std::string::npos);
  CHECK(resumed.find("\"file\"") == std::string::npos);
  CHECK(window->display(48000).find("clearPreview") == std::string::npos);
  const auto before = project.current().save();

  CHECK(window->receive(trial) == result::sent);
  CHECK(window->receive(loop) == result::sent);
  consume();
  CHECK(player.current() != original && player.inspect().running);
  CHECK(window->receive("ready") == result::ready);
  CHECK(window->display(48000).find("\"file\"") != std::string::npos);
  consume();
  CHECK(player.current() == original && !player.inspect().running);
  CHECK(project.current().save() == before);

  // a crashed page may never finish reloading. release it immediately.
  CHECK(window->receive(loop) == result::sent);
  consume();
  CHECK(player.inspect().running);
  CHECK(window->receive("detached") == result::sent);
  CHECK(window->receive(note) == result::ignored);
  CHECK(window->receive("poll") == result::ignored);
  consume();
  CHECK(!player.inspect().running && project.current().save() == before);
  CHECK(window->receive("ready") == result::ready);
  CHECK(window->display(48000).find("\"file\"") != std::string::npos);
  project.deactivate();
}

void expression_ownership() {
  using editor::result;
  session project(device::voice);
  auto window = std::make_unique<editor::connection>(project);
  CHECK(project.load(preset_file("init")));
  CHECK(project.activate(48000, window->listener()));
  CHECK(window->receive("ready") == result::ready);
  window->display(48000);

  gestures host;
  auto& output = project.begin_block();
  auto midi = [&](int status, int a, int b) { output.play(output.keys.midi(status, a, b)); };
  auto check = [&](double pitch, double pressure, double wheel) {
    std::array<float, 64> left, right;
    in_audio_callback = true;
    window->consume(output, host);
    output.player().render(left, right);
    const auto status = output.player().inspect();
    in_audio_callback = false;
    CHECK(status.current && status.count == 1 && status.pitch == pitch);
    const auto index = knf::ids::pressure - knf::ids::inputs[0];
    CHECK(status.current->controls.values[index] == pressure);
    CHECK(status.current->controls.values[knf::ids::wheel - knf::ids::inputs[0]] == wheel);
  };
  CHECK(window->receive(R"({"type":"on","handle":72,"key":48,"v":92})") == result::sent);
  CHECK(window->receive(R"({"type":"keyPressure","handle":72,"value":0.42})") == result::sent);
  CHECK(window->receive(R"({"type":"keyTuning","handle":72,"value":-0.75})") == result::sent);
  check(47.25, .42, 0);
  CHECK(window->receive(R"({"type":"keyPressure","handle":72,"value":null})") == result::sent);
  check(47.25, 0, 0);
  CHECK(window->receive(R"({"type":"keyTuning","handle":72,"value":0})") == result::sent);
  check(48, 0, 0);
  CHECK(window->receive(R"({"type":"panic"})") == result::sent);
  window->consume(output, host);

  midi(0x90, 57, 100);
  CHECK(window->receive(R"({"type":"keyTuning","handle":1,"value":2})") == result::sent);
  midi(0xa0, 57, 93);
  midi(0xd0, 51, 0);
  check(57, 93 / 127., 0);
  midi(0xb0, 121, 0);
  midi(0xb0, 64, 127);
  midi(0x80, 57, 0);
  midi(0xe0, 0, 96);
  midi(0xd0, 85, 0);
  midi(0xb0, 1, 42);
  check(58, 85 / 127., 42 / 127.);
  const auto variation = [&] {
    const auto slot = knf::ids::random - knf::ids::inputs[0];
    return output.player().inspect().current->controls.values[slot];
  };
  const double first = variation();

  CHECK(window->receive(R"({"type":"pressure","value":0.25})") == result::sent);
  CHECK(window->receive(R"({"type":"bend","value":-3})") == result::sent);
  CHECK(window->receive(R"({"type":"wheel","value":0.75})") == result::sent);
  check(54, .25, .75);
  window->close();
  check(58, 85 / 127., 42 / 127.);
  midi(0xb0, 64, 0);
  CHECK(output.player().inspect().current->playing.gate != knf::player::indefinite);
  midi(0x90, 57, 100);
  CHECK(variation() != first);
  project.deactivate();
}

void switch_instrument() {
  const auto voice = preset_file("undertow");
  const auto drum = preset_file("hold");
  session project;
  editor::connection link(project);
  CHECK(project.load(voice));
  CHECK(project.activate(48000));
  CHECK(link.receive("ready") == editor::result::ready);
  CHECK(link.display(48000).find(R"("switchable":true)") != std::string::npos);

  // changing instrument is a fresh start. a gesture cannot switch a voice into a kit.
  const auto first = project.begin_block().identity();
  CHECK(!project.revise(drum));
  CHECK(!project.remember(drum));
  CHECK(
      link.receive(R"({"type":"program","restart":true,"file":)" + drum + "}") ==
      editor::result::loaded
  );
  CHECK(project.begin_block().identity().preset != first.preset);
  CHECK(project.revise(drum));
  CHECK(!project.revise(voice));
  CHECK(project.load(voice));
  CHECK(project.begin_block().identity().preset == first.preset + 2);
  project.deactivate();

  session fixed(device::voice);
  CHECK(fixed.load(voice));
  CHECK(!fixed.switchable());
  CHECK(!fixed.load(drum));
}
} // namespace

int main() {
  solo_parts();
  listen_to_a_strike();
  observed_insert();
  record_output();
  keep_cut();
  recent_output();
  replacement_during_poll();
  audition();
  status_without_capture();
  cycle_packets();
  hidden_editor();
  switch_instrument();
  expression_ownership();
  session_edits();
  automation_while_editing();
  assigned_controls();
  last_value_during_block();
  queued_splits();
  live_material();
  live_table();
  audition_drawings();
  compare_settings();
  compare_drawings();
  borrowed_cycles();
}
