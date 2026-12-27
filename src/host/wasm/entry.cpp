#include "document/document.hpp"
#include "host/monitor.hpp"
#include "host/wasm/export.hpp"

#include <utility>

// one wasm instance per instrument. all memory below belongs to that instance.
namespace {
using namespace knf;

document::recordings media;
document::drawing_cache drawings;
node_id recording_id{};

struct transfer {
  std::string key;
  std::shared_ptr<recording> item;
  unsigned length{};
};

transfer pending;
host::monitor meters;
std::unique_ptr<player::instrument> engine;
double rate{};

std::vector<double> input;
std::vector<player::phase_copy> phases;
std::array<float, 128> left, right;
} // namespace

void initialize(double sample_rate) KNF_EXPORT(initialize) {
  rate = sample_rate;
  engine = std::make_unique<player::instrument>(rate, &meters);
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
  pending.item->id = ++recording_id;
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

void stage_drawings(const char* data, unsigned size) KNF_EXPORT(stage_drawings) {
  document::stage_drawings({data, size}, media, drawings);
}

const char* install(const char* data, unsigned size, bool restart, node_id solo) KNF_EXPORT(
    install
) {
  auto next = document::prepare({data, size}, media, drawings);
  if (next.error) {
    return next.error;
  }
  if (input.size() % 2) {
    return "Invalid phase mapping";
  }

  phases.clear();
  for (unsigned i = 0; i < input.size(); i += 2) {
    phases.push_back({node_id(input[i]), node_id(input[i + 1])});
  }
  engine->install(std::move(next.sound), restart, phases);
  engine->solo(solo);
  return nullptr;
}

bool edit(node_id id, unsigned port, unsigned scope, bool inherit, double value) KNF_EXPORT(
    edit
) {
  return engine->set({id, port, stroke(scope), inherit ? std::nullopt : std::optional(value)});
}

const char* replace_phrase(const char* data, unsigned size) KNF_EXPORT(phrase) {
  phrase grid;
  if (auto* error = document::read_phrase({data, size}, grid)) {
    return error;
  }
  return engine->exchange_phrase(grid) ? nullptr : "Invalid phrase";
}

bool holds(node_id id) KNF_EXPORT(holds) {
  if (input.size() % 2 || input.size() > 2 * limits::modulators) {
    return false;
  }
  std::vector<step::hold> values(input.size() / 2);
  for (unsigned i = 0; i < input.size(); i += 2) {
    const double key = input[i];
    if (!(key > 0 && key < ids::velocity)) {
      return false;
    }
    values[i / 2] = {node_id(key), input[i + 1]};
  }
  return engine->exchange_holds(id, values);
}

bool draw(node_id id, unsigned scope, const char* data, unsigned size) KNF_EXPORT(draw) {
  return document::reshape(
      *engine,
      id,
      stroke(scope),
      size ? std::string_view(data, size) : std::string_view{},
      media
  );
}

const double* note_on(
    node_id id, int key, int velocity, node_id pad, bool alt, node_id preview, int channel
) KNF_EXPORT(on) {
  engine->note_on({id, key, velocity, pad, alt, preview, channel});
  return meters.take_hits();
}

void note_off(node_id id, bool cut) KNF_EXPORT(off) {
  engine->note_off(id, cut);
}

void pressure(double value) KNF_EXPORT(pressure) {
  engine->aftertouch(value);
}

void bend(double value) KNF_EXPORT(bend) {
  engine->pitch_bend(value);
}

void solo(node_id id) KNF_EXPORT(solo) {
  engine->solo(id);
}

void listen(node_id id, bool upper) KNF_EXPORT(listen) {
  engine->listen(id, upper);
}

void sync_clock(
    double beat, double bpm, double increment, bool playing, double seconds
) KNF_EXPORT(sync_clock) {
  engine->sync({beat, bpm, increment, playing, seconds});
}

void loop(bool enable) KNF_EXPORT(loop) {
  engine->loop(enable);
}

void panic() KNF_EXPORT(panic) {
  engine->panic();
}

const double* status(node_id pad) KNF_EXPORT(status) {
  return meters.read(*engine, pad, rate);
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

  engine->render({left.data(), count}, {right.data(), count});
  return meters.take_hits();
}
