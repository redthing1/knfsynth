#include "host/native/session.hpp"
#include "check.hpp"
#include "host/native/library.hpp"

#include <cmath>
#include <iostream>
#include <thread>

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

using namespace knf;

namespace {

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
