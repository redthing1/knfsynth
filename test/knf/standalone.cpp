#include "check.hpp"
#include "host/native/library.hpp"
#include "host/standalone/runtime.hpp"

#include <algorithm>
#include <cmath>

extern bool in_audio_callback;
using namespace knf::host;

namespace {
void render(standalone::runtime& app, std::span<float> output) {
  in_audio_callback = true;
  app.render(output.data(), unsigned(output.size() / 2));
  in_audio_callback = false;
}

void send(standalone::runtime& app, std::initializer_list<unsigned char> bytes) {
  in_audio_callback = true;
  app.input.send(bytes);
  in_audio_callback = false;
}

std::string init() {
  for (const auto& patch : library()) {
    if (std::string_view(patch.key) == "init") {
      return std::string(patch.file);
    }
  }
  return {};
}

void same_player() {
  auto app = std::make_unique<standalone::runtime>();
  session direct(device::voice);
  CHECK(direct.load(initial_patch(device::voice)));
  CHECK(direct.activate(standalone::runtime::rate));
  CHECK(app->open(initial_patch(device::voice)));
  CHECK(app->message("ready", true).find(R"("switchable":true)") != std::string::npos);
  auto& live = direct.begin_block();

  const auto compare = [&] {
    std::array<float, 1706> stereo;
    std::array<float, 853> left, right;
    render(*app, stereo);
    live.player().render(left, right);
    float peak = 0;
    for (unsigned i = 0; i < left.size(); ++i) {
      CHECK(left[i] == stereo[i * 2]);
      CHECK(right[i] == stereo[i * 2 + 1]);
      peak = std::max(peak, std::abs(left[i]));
    }
    CHECK(peak > .0001f);
  };

  send(*app, {0x92, 41, 112});
  send(*app, {0xd2, 51});
  live.play(live.keys.midi(0x92, 41, 112));
  live.play(live.keys.midi(0xd2, 51, 0));
  compare();
  CHECK(app->message("poll", true).find("status") != std::string::npos);
  send(*app, {0xe2, 64, 72});
  send(*app, {0xb2, 64, 127});
  send(*app, {0x82, 41, 0});
  live.play(live.keys.midi(0xe2, 64, 72));
  live.play(live.keys.midi(0xb2, 64, 127));
  live.play(live.keys.midi(0x82, 41, 0));
  compare();
  app->input.unplug();
  live.play(live.keys.disconnect());
  live.play(live.keys.midi(0xb0, 121, 0));
  compare();

  const auto file = initial_patch(device::drum);
  auto packet = R"({"type":"program","restart":true,"file":)" + file + "}";
  CHECK(app->message(packet, true).empty());
  std::array<float, 512> out;
  render(*app, out);
  CHECK(std::all_of(out.begin(), out.end(), [](float value) { return value == 0; }));

  CHECK(app->message(R"({"type":"loop","play":true})", true).empty());
  render(*app, out);
  const auto back =
      R"({"type":"program","restart":true,"file":)" + initial_patch(device::voice) + "}";
  CHECK(app->message(back, true).empty());
  render(*app, out);
  CHECK(std::any_of(out.begin(), out.end(), [](float value) {
    return std::abs(value) > .001f;
  }));
}

void unplug_while_held() {
  auto app = std::make_unique<standalone::runtime>();
  CHECK(app->open(init()));
  app->message("ready", false);
  std::array<float, 514> out;
  const auto tail = [&] {
    for (unsigned i = 0; i < 1100; ++i) {
      render(*app, out);
    }
    float peak = 0;
    for (auto x : out) {
      peak = std::max(peak, std::abs(x));
    }
    return peak;
  };

  send(*app, {0x90, 60, 95});
  send(*app, {0xb0, 64, 127});
  send(*app, {0x80, 60, 0});
  CHECK(tail() > .001);
  app->input.unplug();
  CHECK(tail() < .0001);

  CHECK(app->message(R"({"type":"on","handle":1500000001,"key":61,"v":110})", true).empty());
  send(*app, {0x90, 77, 100});
  render(*app, out);
  for (unsigned i = 0; i < 1500; ++i) {
    send(*app, {0xd0, 42});
  }
  send(*app, {0x80, 77, 0});
  CHECK(tail() > .001);
  app->message(R"({"type":"off","handle":1500000001})", true);
  CHECK(tail() < .0001);
}

void edit_without_output() {
  auto app = std::make_unique<standalone::runtime>();
  const auto file = initial_patch(device::voice);
  CHECK(app->open(file));
  app->message("ready", false);

  const auto patch = sound::open(device::voice, file);
  const auto* level = patch->find(1);
  CHECK(level);
  const auto edit = R"({"type":"panel","changes":[{"target":)" + std::to_string(level->node) +
                    R"(,"index":)" + std::to_string(level->port) + R"(,"value":-19}]})";
  for (unsigned i = 0; i < 2024; ++i) {
    CHECK(app->message(edit, false).empty());
    CHECK(app->message("finish", false).empty());
    send(*app, {0x90, 32, 124});
  }
  CHECK(app->message(R"({"type":"on","handle":1500000001,"key":39,"v":109})", false).empty());
  app->resume();
  std::array<float, 1024> out;
  render(*app, out);
  CHECK(std::all_of(out.begin(), out.end(), [](float x) { return x == 0; }));
  CHECK(app->message("poll", true).find(R"("level",-19)") != std::string::npos);

  CHECK(app->message(R"({"type":"loop","play":true})", false).empty());
  app->resume();
  render(*app, out);
  CHECK(std::any_of(out.begin(), out.end(), [](float x) { return std::abs(x) > .001; }));
}
} // namespace

int main() {
  edit_without_output();
  same_player();
  unplug_while_held();
}
