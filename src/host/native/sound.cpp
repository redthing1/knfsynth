#include "host/native/session.hpp"

#include <utility>

namespace knf::host {
static_assert(std::atomic<double>::is_always_lock_free);

player::edit parameter::current() const noexcept {
  return {node, port, stroke::shared, value.load(std::memory_order_relaxed)};
}

void sound::bind(
    parameter& control, unsigned id, node_id node, module_kind kind, std::string_view key
) {
  const auto* field = port(kind, key);
  control.id = id;
  control.node = node;
  control.label = field->name;
  control.field = field;
  control.port = unsigned(field - ports(kind).data());
  control.value.store(
      node ? graph->find(node)->base.*field->field : field->initial, std::memory_order_relaxed
  );
}

sound::sound(
    std::string bytes, document::result decoded, std::shared_ptr<sample_set> media, bool reuse
)
    : samples(std::move(media)), kind(decoded.drum ? device::drum : device::voice),
      linked(reuse), file(std::move(bytes)), graph(std::move(decoded.sound)) {
  unsigned index = 0;
  for (const auto& [id, key] : outputs) {
    bind(parameters[index++], id, ids::main, module_kind::main, key);
  }

  for (unsigned i = 0; i < decoded.macros.size(); ++i) {
    auto& slot = decoded.macros[i];
    auto& control = parameters[index++];
    bind(control, 101 + i, slot.id, module_kind::macro, "value");
    control.label =
        "Macro " + std::to_string(i + 1) + " · " + (slot.id ? slot.name : "Unassigned");
  }
}

bool sound::same_device(const document::result& other) const noexcept {
  return !other.error && other.drum == (kind == device::drum);
}

bool sound::matches(const document::result& other) const noexcept {
  if (!same_device(other)) {
    return false;
  }
  for (unsigned i = 0; i < other.macros.size(); ++i) {
    if (other.macros[i].id != parameters[std::size(outputs) + i].node) {
      return false;
    }
  }
  return true;
}

bool sound::can_link(std::string_view body) {
  if (samples->audio.empty()) {
    return true;
  }
  // take the encoded rows once, when the first edit detaches the small
  // document from the original file. until then, keep byte-exact recall.
  if (samples->rows.empty()) {
    samples->rows = document::recording_rows(file);
  }
  return !samples->rows.empty() &&
         body.size() + samples->rows.size() + std::string_view(R"(,"recordings":)").size() <=
             limits::file_bytes;
}

std::unique_ptr<sound> sound::open(
    std::optional<device> fixed, std::string bytes, sound* previous
) {
  if (previous && !previous->can_link(bytes)) {
    return {};
  }
  auto media = previous ? previous->samples : std::make_shared<sample_set>();
  auto decoded = previous ? document::snapshot(bytes, media->audio, true)
                          : document::open(bytes, &media->audio);
  if (decoded.error || !decoded.sound) {
    return {};
  }
  const auto instrument = decoded.drum ? device::drum : device::voice;
  if (fixed && *fixed != instrument) {
    return {};
  }
  return std::unique_ptr<sound>(
      new sound(std::move(bytes), std::move(decoded), std::move(media), previous != nullptr)
  );
}

std::string sound::save() const {
  std::vector<player::edit> edits;
  for (const auto& p : parameters) {
    if (p.node) {
      edits.push_back(p.current());
    }
  }
  return document::update(
      file, edits, linked ? std::string_view(samples->rows) : std::string_view{}
  );
}

const parameter* sound::find(unsigned id) const noexcept {
  for (const auto& p : parameters) {
    if (p.id == id) {
      return &p;
    }
  }
  return nullptr;
}

} // namespace knf::host
