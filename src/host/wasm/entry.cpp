#include "document/document.hpp"
#include "host/monitor.hpp"
#include "host/wasm/banks.hpp"
#include "host/wasm/export.hpp"
#include "host/wasm/tables.hpp"
#include "knf/dsp/sources/operator.hpp"
#include "knf/math/spectrum.hpp"

#include <algorithm>
#include <optional>
#include <utility>

// one wasm instance per instrument. all memory below belongs to that instance.
namespace {
using namespace knf;

document::recordings media;
document::drawing_cache drawings;
document::drawing_batch edits;

struct transfer {
  std::string key;
  std::shared_ptr<recording> item;
  unsigned length{};
};

// create the monitor with the player. a static monitor with a vtable
// would embed its entire empty frame buffer in the wasm data section.
struct playback {
  double rate;
  host::monitor meters;
  player::instrument synth;
  std::optional<document::draft> incoming;
  std::unique_ptr<player::program> ready;

  explicit playback(double rate) : rate(rate), synth(rate, &meters) {}
};

transfer pending;
std::unique_ptr<playback> audio;

std::vector<double> input;
std::vector<player::phase_copy> phases;
std::array<float, 128> left, right;
std::array<float, 4 * spectrum::max_frames> signals;
std::array<float, unsigned(dsp::maximum_rate * .32)> held;
} // namespace

void initialize(double sample_rate) KNF_EXPORT(initialize) {
  // a running worklet can switch to its first operator between audio blocks.
  dsp::operator_wave::prepare();
  audio = std::make_unique<playback>(sample_rate);
}

void forget_recording(const char* key, unsigned size) KNF_EXPORT(forget_recording) {
  const auto found = media.find(std::string_view(key, size));
  if (found != media.end()) {
    media.erase(found);
  }
}

bool begin_recording(
    const char* key, unsigned size, double sample_rate, unsigned count
) KNF_EXPORT(begin_recording) {
  if (size == 0 || size > limits::name ||
      !(sample_rate >= limits::min_rate && sample_rate <= limits::max_rate) || count < 2 ||
      count > limits::recording_seconds * sample_rate ||
      media.contains(std::string_view(key, size))) {
    return false;
  }

  // reserve address space once. touch only the pages the host is about to fill.
  pending = {std::string(key, size), std::make_shared<knf::recording>(), count};
  pending.item->rate = sample_rate;
  pending.item->audio.reserve(count);
  return true;
}

float* append_recording(unsigned count) KNF_EXPORT(append_recording) {
  if (!pending.item || count > pending.length - pending.item->audio.size()) {
    return nullptr;
  }
  auto& samples = pending.item->audio;
  const auto offset = samples.size();
  samples.resize(offset + count);
  return samples.data() + offset;
}

bool finish_recording() KNF_EXPORT(finish_recording) {
  if (!pending.item || pending.item->audio.size() != pending.length) {
    return false;
  }
  media.emplace(std::move(pending.key), std::move(pending.item));
  return true;
}

double* reserve_packet(unsigned count) KNF_EXPORT(reserve) {
  input.resize(count);
  return input.data();
}

bool stage_banks(bool panel) KNF_EXPORT(stage_banks) {
  auto& batch = panel ? edits : drawings.pending;
  const bool valid = host::append_banks(input, batch.entries) &&
                     batch.entries.size() <= document::drawing_batch::limit;
  if (!panel && !valid) {
    drawings.invalid = true;
  }
  return valid;
}

bool stage_table(bool panel, bool valid) KNF_EXPORT(stage_table) {
  auto& batch = panel ? edits : drawings.pending;
  auto& entry = batch.entries.emplace_back();
  if (valid) {
    entry = host::prepared_table();
  }
  return valid_drawing(module_kind::table, entry);
}

void stage_drawings(const char* data, unsigned size) KNF_EXPORT(stage_drawings) {
  document::stage_drawings({data, size}, media, drawings);
}

const char* decode_program(const char* data, unsigned size) KNF_EXPORT(decode_program) {
  const auto error = audio->incoming.emplace().decode({data, size}, media, drawings);
  if (error) {
    audio->incoming.reset();
  }
  return error;
}

const char* prepare_program() KNF_EXPORT(prepare_program) {
  const auto error = audio->incoming->prepare(audio->ready, audio->rate);
  audio->incoming.reset();
  return error;
}

const char* install(bool restart) KNF_EXPORT(install) {
  auto ready = std::move(audio->ready);
  if (input.size() % 2) {
    return "Invalid phase mapping";
  }

  phases.clear();
  for (unsigned i = 0; i < input.size(); i += 2) {
    phases.push_back({node_id(input[i]), node_id(input[i + 1])});
  }
  audio->synth.install(std::move(ready), restart, phases);
  return nullptr;
}

bool edit(node_id id, unsigned port, unsigned scope, bool inherit, double value) KNF_EXPORT(
    edit
) {
  return audio->synth.set(
      {id, port, stroke(scope), inherit ? std::nullopt : std::optional(value)}
  );
}

const char* replace_phrase(const char* data, unsigned size) KNF_EXPORT(phrase) {
  phrase grid;
  if (auto* error = document::read_phrase({data, size}, grid)) {
    return error;
  }
  return audio->synth.exchange_phrase(grid) ? nullptr : "Invalid phrase";
}

bool holds(node_id id) KNF_EXPORT(holds) {
  if (input.size() % 2 || input.size() > 2 * limits::modulators) {
    return false;
  }
  std::vector<held_value> values(input.size() / 2);
  for (unsigned i = 0; i < input.size(); i += 2) {
    const double key = input[i];
    if (!(key > 0 && key < ids::velocity)) {
      return false;
    }
    values[i / 2] = {node_id(key), input[i + 1]};
  }
  return audio->synth.exchange_holds(id, values);
}

bool stage_edit(node_id id, unsigned scope, const char* data, unsigned size) KNF_EXPORT(
    stage_edit
) {
  return document::stage_edit(
      edits,
      audio->synth,
      id,
      stroke(scope),
      size ? std::string_view(data, size) : std::string_view{},
      media
  );
}

bool advance_drawings(bool panel, unsigned budget) KNF_EXPORT(advance_drawings) {
  auto& batch = panel ? edits : drawings.pending;
  return batch.advance(budget);
}

bool draw(node_id id, unsigned scope, unsigned index) KNF_EXPORT(draw) {
  return index < edits.entries.size() &&
         audio->synth.replace_drawing(id, stroke(scope), edits.entries[index]);
}

bool listen_cycle(node_id id, unsigned index, node_id hand, unsigned mask) KNF_EXPORT(
    listen_cycle
) {
  return index < edits.entries.size() &&
         audio->synth.listen_cycle(id, edits.entries[index], {hand, mask});
}

void end_edits() KNF_EXPORT(end_edits) {
  edits.work.clear();
  edits.entries.clear();
}

const double* note_on(
    node_id id,
    int key,
    int velocity,
    node_id pad,
    bool alt,
    node_id preview,
    int channel,
    bool when_idle,
    unsigned repeat_step
) KNF_EXPORT(on) {
  audio->synth.note_on({id, key, velocity, pad, alt, preview, channel}, when_idle, repeat_step);
  return audio->meters.take_hits();
}

void note_off(node_id id, bool cut) KNF_EXPORT(off) {
  audio->synth.note_off(id, cut);
}

void key_pressure(node_id id, double value, bool clear) KNF_EXPORT(key_pressure) {
  audio->synth.key_pressure(id, clear ? std::nullopt : std::optional{value});
}

void key_sustain(node_id id) KNF_EXPORT(key_sustain) {
  audio->synth.key_sustain(id);
}

void key_tuning(node_id id, double semitones) KNF_EXPORT(key_tuning) {
  audio->synth.key_tuning(id, semitones);
}

void pressure(double value) KNF_EXPORT(pressure) {
  audio->synth.aftertouch(value);
}

void wheel(double value) KNF_EXPORT(wheel) {
  audio->synth.mod_wheel(value);
}

void bend(double value) KNF_EXPORT(bend) {
  audio->synth.pitch_bend(value);
}

void solo(node_id id, unsigned count) KNF_EXPORT(solo) {
  if (!count) {
    return audio->synth.solo(id);
  }
  player::solo_selection group;
  if (count > group.ids.size() || count != input.size()) {
    return;
  }
  for (unsigned i = 0; i < count; ++i) {
    if (!(input[i] >= 1 && input[i] <= UINT32_MAX)) {
      return;
    }
    group.ids[i] = node_id(input[i]);
  }
  audio->synth.solo(group);
}

void compare_power(node_id id, unsigned scope) KNF_EXPORT(compare_power) {
  audio->synth.compare_power(id, stroke(scope));
}

void freeze(node_id id, bool down) KNF_EXPORT(freeze) {
  audio->synth.freeze(id, down);
}

void listen(
    node_id id, unsigned outlet, double frequency, node_id hand, unsigned mask
) KNF_EXPORT(listen) {
  audio->synth.listen(id, outlet, frequency, {hand, mask});
}

void observe(node_id first, node_id last) KNF_EXPORT(observe) {
  audio->synth.trace().select({first, last});
}

float* trace_data(unsigned count) KNF_EXPORT(trace_data) {
  return count <= signals.size() ? signals.data() : nullptr;
}

unsigned trace_samples() KNF_EXPORT(trace_samples) {
  return audio->synth.trace().copy_to(signals);
}

// the editor runs the transform on its own instance of the same module.
unsigned trace_spectrum(unsigned count, double rate) KNF_EXPORT(trace_spectrum) {
  if (count > signals.size()) {
    return 0;
  }
  static spectrum analyzer;
  const auto levels = analyzer.measure(std::span(signals).first(count), rate);
  auto write = signals.begin();
  for (const auto* trace :
       {&levels.input, &levels.output, &levels.input_hz, &levels.output_hz}) {
    write = std::copy(trace->begin(), trace->end(), write);
  }
  return spectrum::points;
}

unsigned held_frames(node_id id) KNF_EXPORT(held_frames) {
  return audio->synth.held_audio(id, held);
}

const float* held_data() KNF_EXPORT(held_data) {
  return held.data();
}

unsigned recent_frames() KNF_EXPORT(recent_frames) {
  return audio->synth.recent_frames();
}

void sync_clock(
    double beat, double bpm, double increment, bool playing, double seconds
) KNF_EXPORT(sync_clock) {
  audio->synth.sync({beat, bpm, increment, playing, seconds});
}

void loop(bool enable) KNF_EXPORT(loop) {
  audio->synth.loop(enable);
}

void panic() KNF_EXPORT(panic) {
  audio->synth.panic();
}

const double* status(node_id pad) KNF_EXPORT(status) {
  return audio->meters.read(audio->synth, pad, audio->rate);
}

float* output_left() KNF_EXPORT(left) {
  return left.data();
}

float* output_right() KNF_EXPORT(right) {
  return right.data();
}

const double* render(unsigned count) KNF_EXPORT(render) {
  if (count > left.size()) {
    return nullptr;
  }

  audio->synth.render({left.data(), count}, {right.data(), count});
  return audio->meters.take_hits();
}
