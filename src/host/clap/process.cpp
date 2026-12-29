
#include "host/clap/plugin.hpp"

#include <algorithm>
#include <cmath>

namespace knf::clap {
namespace {

uint32_t CLAP_ABI audio_count(const clap_plugin_t*, bool input) noexcept {
  return input ? 0 : 1;
}

bool CLAP_ABI audio_info(
    const clap_plugin_t*, uint32_t index, bool input, clap_audio_port_info_t* info
) noexcept {
  if (input || index || !info) {
    return false;
  }
  *info = {0, "Stereo", CLAP_AUDIO_PORT_IS_MAIN, 2, CLAP_PORT_STEREO, CLAP_INVALID_ID};
  return true;
}

uint32_t CLAP_ABI note_count(const clap_plugin_t*, bool input) noexcept {
  return input ? 1 : 0;
}

bool CLAP_ABI note_info(
    const clap_plugin_t*, uint32_t index, bool input, clap_note_port_info_t* info
) noexcept {
  if (!input || index || !info) {
    return false;
  }
  *info = {0, CLAP_NOTE_DIALECT_CLAP | CLAP_NOTE_DIALECT_MIDI, CLAP_NOTE_DIALECT_MIDI, "Notes"};
  return true;
}

void sync(host::performance& sound, const clap_event_transport_t& event) noexcept {
  player::transport update;
  update.playing = event.flags & CLAP_TRANSPORT_IS_PLAYING;
  if (event.flags & CLAP_TRANSPORT_HAS_BEATS_TIMELINE) {
    update.beat = double(event.song_pos_beats) / CLAP_BEATTIME_FACTOR;
  }
  if (event.flags & CLAP_TRANSPORT_HAS_SECONDS_TIMELINE) {
    update.seconds = double(event.song_pos_seconds) / CLAP_SECTIME_FACTOR;
  }
  if (event.flags & CLAP_TRANSPORT_HAS_TEMPO) {
    update.bpm = event.tempo;
    update.tempo_increment = event.tempo_inc;
  }
  sound.player().sync(update);
}

void expression(host::performance& sound, const clap_event_header_t& event) noexcept {
  if (event.space_id != CLAP_CORE_EVENT_SPACE_ID || event.type != CLAP_EVENT_NOTE_EXPRESSION ||
      event.size < sizeof(clap_event_note_expression_t)) {
    return;
  }

  const auto& note = reinterpret_cast<const clap_event_note_expression_t&>(event);
  if (note.port_index != 0 && note.port_index != -1) {
    return;
  }
  const player::key_address address{note.channel, note.key, note.note_id};
  if (note.expression_id == CLAP_NOTE_EXPRESSION_PRESSURE) {
    sound.play(sound.keys.pressure(address, note.value));
  } else if (note.expression_id == CLAP_NOTE_EXPRESSION_TUNING) {
    sound.play(sound.keys.tuning(address, note.value));
  }
}

void apply(host::performance& sound, const clap_event_header_t& event) noexcept {
  if (event.space_id != CLAP_CORE_EVENT_SPACE_ID) {
    return;
  }
  if (event.type == CLAP_EVENT_TRANSPORT && event.size >= sizeof(clap_event_transport_t)) {
    sync(sound, reinterpret_cast<const clap_event_transport_t&>(event));
    return;
  }
  if (event.type == CLAP_EVENT_PARAM_VALUE && event.size >= sizeof(clap_event_param_value_t)) {
    const auto& change = reinterpret_cast<const clap_event_param_value_t&>(event);
    if (change.note_id == -1 && change.port_index == -1 && change.channel == -1 &&
        change.key == -1) {
      sound.set(change.param_id, change.value);
    }
    return;
  }
  if (event.type == CLAP_EVENT_MIDI && event.size >= sizeof(clap_event_midi_t)) {
    const auto& packet = reinterpret_cast<const clap_event_midi_t&>(event);
    if (packet.port_index == 0) {
      const auto& b = packet.data;
      sound.play(sound.keys.midi(b[0], b[1], b[2]));
    }
    return;
  }
  if (event.size < sizeof(clap_event_note_t) ||
      (event.type != CLAP_EVENT_NOTE_ON && event.type != CLAP_EVENT_NOTE_OFF &&
       event.type != CLAP_EVENT_NOTE_CHOKE)) {
    return;
  }
  const auto& note = reinterpret_cast<const clap_event_note_t&>(event);
  if (note.port_index > 0 || note.port_index < -1 || note.channel < -1 || note.key < -1 ||
      note.note_id < -1) {
    return;
  }
  const player::key_address address{note.channel, note.key, note.note_id};
  if (event.type == CLAP_EVENT_NOTE_ON) {
    if (note.port_index != 0 || !(note.velocity >= 0 && note.velocity <= 1)) {
      return;
    }
    // unlike MIDI, a zero-velocity CLAP note-on is still an attack.
    const int velocity = std::max(1, int(std::lround(note.velocity * 127)));
    sound.play(sound.keys.press(address, velocity));
  } else {
    sound.play(sound.keys.release(address, event.type == CLAP_EVENT_NOTE_CHOKE));
  }
}
} // namespace

const clap_plugin_audio_ports_t audio_ports{audio_count, audio_info};
const clap_plugin_note_ports_t note_ports{note_count, note_info};

void CLAP_ABI flush(
    const clap_plugin_t* self,
    const clap_input_events_t* input,
    [[maybe_unused]] const clap_output_events_t* output
) noexcept {
  auto& sound = get(self).session.begin_block();
#ifdef KNF_EDITOR
  edit(get(self), sound, output);
#endif
  const auto count = input ? input->size(input) : 0;
  for (uint32_t i = 0; i < count; ++i) {
    const auto* event = input->get(input, i);
    if (event && event->type == CLAP_EVENT_PARAM_VALUE) {
      apply(sound, *event);
    }
  }
}

clap_process_status CLAP_ABI
process(const clap_plugin_t* self, const clap_process_t* block) noexcept {
  if (!block || block->audio_outputs_count != 1 || !block->audio_outputs) {
    return CLAP_PROCESS_ERROR;
  }
  auto& out = block->audio_outputs[0];
  if (out.channel_count != 2 || !out.data32 || !out.data32[0] || !out.data32[1]) {
    return CLAP_PROCESS_ERROR;
  }
  out.constant_mask = 0;
  auto& sound = get(self).session.begin_block();

  if (block->transport) {
    sync(sound, *block->transport);
  }
#ifdef KNF_EDITOR
  edit(get(self), sound, block->out_events);
#endif

  const auto* input = block->in_events;
  const auto count = input ? input->size(input) : 0;
  uint32_t first_expression = count;
  uint32_t cursor = 0;
  auto render_to = [&](uint32_t end, uint32_t index) {
    if (end > cursor) {
      // a host can send expression before the attack at the same sample.
      for (auto i = first_expression; i < index; ++i) {
        const auto* event = input->get(input, i);
        if (event && event->time == cursor) {
          expression(sound, *event);
        }
      }
      first_expression = count;

      const auto n = end - cursor;
      sound.player().render({out.data32[0] + cursor, n}, {out.data32[1] + cursor, n});
      cursor = end;
    }
  };

  for (uint32_t i = 0; i < count; ++i) {
    const auto* event = input->get(input, i);
    if (!event || event->time < cursor || event->time >= block->frames_count) {
      continue;
    }
    render_to(event->time, i);
    if (event->type == CLAP_EVENT_NOTE_EXPRESSION) {
      first_expression = std::min(first_expression, i);
    } else {
      apply(sound, *event);
    }
  }
  render_to(block->frames_count, count);
#ifdef KNF_EDITOR
  auto& plugin = get(self);
  plugin.ui.link.capture(
      sound.player(),
      plugin.ui.rate,
      {out.data32[0], block->frames_count},
      {out.data32[1], block->frames_count}
  );
#endif
  return CLAP_PROCESS_CONTINUE;
}
} // namespace knf::clap
