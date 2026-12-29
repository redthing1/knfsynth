#include "host.hpp"

#include <algorithm>
#include <cmath>
#include <fstream>
#include <variant>
#include <vector>

namespace {
using event = std::variant<
    clap_event_note_t,
    clap_event_note_expression_t,
    clap_event_midi_t,
    clap_event_param_value_t,
    clap_event_transport_t>;

clap_event_header_t& header(event& item) {
  return std::visit([](auto& data) -> clap_event_header_t& { return data.header; }, item);
}

clap_event_param_value_t change(clap_id id, double value) {
  return {
      {sizeof(clap_event_param_value_t),
       0,
       CLAP_CORE_EVENT_SPACE_ID,
       CLAP_EVENT_PARAM_VALUE,
       0},
      id,
      nullptr,
      -1,
      -1,
      -1,
      -1,
      value
  };
}

std::vector<event> read_events(std::istream& input) {
  std::vector<event> events;
  unsigned time;
  std::string type;
  int a, b;
  double c;
  while (input >> time >> type >> a >> b >> c) {
    if (type == "midi") {
      events.emplace_back(
          clap_event_midi_t{
              {sizeof(clap_event_midi_t), time, CLAP_CORE_EVENT_SPACE_ID, CLAP_EVENT_MIDI, 0},
              0,
              {uint8_t(a), uint8_t(b), uint8_t(c)}
          }
      );
    } else if (type == "pressure" || type == "tuning") {
      clap_event_note_expression_t expression{};
      expression.header = {
          sizeof(expression), time, CLAP_CORE_EVENT_SPACE_ID, CLAP_EVENT_NOTE_EXPRESSION, 0
      };
      expression.expression_id =
          type == "pressure" ? CLAP_NOTE_EXPRESSION_PRESSURE : CLAP_NOTE_EXPRESSION_TUNING;
      expression.note_id = a;
      expression.key = int16_t(b);
      expression.value = c;
      events.emplace_back(expression);
    } else if (type == "transport") {
      clap_event_transport_t clock{};
      clock.header = {sizeof(clock), time, CLAP_CORE_EVENT_SPACE_ID, CLAP_EVENT_TRANSPORT, 0};
      clock.flags = CLAP_TRANSPORT_HAS_TEMPO | CLAP_TRANSPORT_IS_PLAYING |
                    CLAP_TRANSPORT_HAS_BEATS_TIMELINE | CLAP_TRANSPORT_HAS_SECONDS_TIMELINE;
      clock.song_pos_seconds = a * CLAP_SECTIME_FACTOR / 8;
      clock.song_pos_beats = a * CLAP_BEATTIME_FACTOR / 16;
      clock.tempo = b;
      clock.tempo_inc = c;
      events.emplace_back(clock);
    } else if (type == "value") {
      header(events.emplace_back(change(a, c))).time = time;
    } else {
      CHECK(type == "on" || type == "off" || type == "cut");
      const auto kind = type == "on"    ? CLAP_EVENT_NOTE_ON
                        : type == "off" ? CLAP_EVENT_NOTE_OFF
                                        : CLAP_EVENT_NOTE_CHOKE;
      events.emplace_back(
          clap_event_note_t{
              {sizeof(clap_event_note_t), time, CLAP_CORE_EVENT_SPACE_ID, uint16_t(kind), 0},
              a,
              0,
              0,
              int16_t(b),
              c / 127.
          }
      );
    }
  }
  CHECK(input.eof() && !events.empty());
  return events;
}

struct sequence {
  const clap_input_events_t api{this, count, get};
  std::vector<event> block;

  static uint32_t CLAP_ABI count(const clap_input_events_t* list) {
    return uint32_t(static_cast<sequence*>(list->ctx)->block.size());
  }

  static const clap_event_header_t* CLAP_ABI get(const clap_input_events_t* list, uint32_t i) {
    return &header(static_cast<sequence*>(list->ctx)->block.at(i));
  }
};

void controls(const clap_plugin_t* plugin) {
  const auto& params = extension<clap_plugin_params_t>(plugin, CLAP_EXT_PARAMS);
  CHECK(params.count(plugin) == 11);
  for (uint32_t i = 0; i < params.count(plugin); ++i) {
    clap_param_info_t info{};
    CHECK(params.get_info(plugin, i, &info));
    CHECK(info.id == (i < 3 ? i + 1 : 101 + i - 3));
    double current = -1, parsed = -1;
    CHECK(params.get_value(plugin, info.id, &current));
    char text[128]{};
    CHECK(params.value_to_text(plugin, info.id, current, text, sizeof(text)));
    CHECK(params.text_to_value(plugin, info.id, text, &parsed) && current == parsed);
    CHECK(!params.text_to_value(plugin, info.id, "nonsense", &parsed));
    if (std::string_view(info.name).ends_with(" · Output")) {
      CHECK(std::string_view(text) == "Dip 50%");
      CHECK(params.value_to_text(plugin, info.id, 0, text, sizeof(text)));
      CHECK(std::string_view(text) == "Band");
      CHECK(params.text_to_value(plugin, info.id, "12 dB 65%", &parsed));
      CHECK(std::abs(parsed - 16.25) < 1e-9);
      CHECK(!params.text_to_value(plugin, info.id, "Band 32%", &parsed));
    }
  }
  char exact[8]{};
  double x = 0;
  CHECK(params.value_to_text(plugin, 1, -4.5, exact, sizeof(exact)));
  CHECK(std::string_view(exact) == "-4.5 dB");
  CHECK(!params.value_to_text(plugin, 1, -4.5, exact, sizeof(exact) - 1));
  CHECK(params.text_to_value(plugin, 1, "-.5dB", &x) && x == -.5);
  CHECK(params.text_to_value(plugin, 1, " 002", &x) && x == 2.);
  CHECK(params.text_to_value(plugin, 1, "+2.", &x) && x == 2.);
  CHECK(params.text_to_value(plugin, 1, "-1.25e-2 dB", &x) && x == -.0125);
  for (const auto* bad : {"", ".", "dB", "--4", "2%", "2.1 dB extra", "1e400", "nan", "inf"}) {
    CHECK(!params.text_to_value(plugin, 1, bad, &x));
  }

  // flush before activation exercises the inactive state path.
  sequence pending;
  pending.block.emplace_back(change(1, -8.25));
  params.flush(plugin, &pending.api, nullptr);
}
} // namespace

void play(const clap_plugin_t* plugin, const std::string& name) {
  controls(plugin);
  std::ifstream score(name + ".events");
  unsigned rate, length;
  CHECK(score >> rate >> length);
  auto events = read_events(score);
  CHECK(plugin->activate(plugin, rate, 1, 331));
  CHECK(plugin->start_processing(plugin));

  std::vector<float> data(length * 2);
  sequence input;
  float* samples[2]{};
  clap_audio_buffer_t out{samples, nullptr, 2, 0, 0};
  clap_process_t block{};
  block.audio_outputs = &out;
  block.audio_outputs_count = 1;
  block.in_events = &input.api;

  auto render = [&](unsigned frame, unsigned count) {
    block.steady_time = frame;
    block.frames_count = count;
    samples[0] = data.data() + frame;
    samples[1] = samples[0] + length;
    CHECK(plugin->process(plugin, &block) != CLAP_PROCESS_ERROR);
  };

  render(0, 127);
  plugin->reset(plugin);

  constexpr unsigned sizes[]{113, 7, 331, 64, 127};
  auto next = events.begin();
  unsigned i = 0;
  for (unsigned at = 0; at < length;) {
    const auto n = std::min(length - at, sizes[i++ % std::size(sizes)]);
    input.block.clear();
    while (next != events.end() && header(*next).time < at + n) {
      CHECK(header(*next).time >= at);
      header(input.block.emplace_back(*next++)).time -= at;
    }
    render(at, n);
    at += n;
  }
  CHECK(next == events.end());
  plugin->stop_processing(plugin);
  plugin->deactivate(plugin);
  float peak{};
  for (const auto sample : data) {
    CHECK(std::isfinite(sample));
    peak = std::max(peak, std::abs(sample));
  }
  CHECK(peak > 0);
  std::ofstream(name + ".f32", std::ios::binary)
      .write(
          reinterpret_cast<const char*>(data.data()),
          std::streamsize(data.size() * sizeof(float))
      );
}
