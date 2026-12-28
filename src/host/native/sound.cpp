#include "host/native/session.hpp"

#include <utility>

namespace knf::host {
static_assert(std::atomic<double>::is_always_lock_free);

player::edit parameter::current() const noexcept {
  return {node, port, stroke::shared, read()};
}

void sound::bind(
    parameter& control, unsigned id, node_id node, module_kind kind, std::string_view key
) {
  const auto* info = port(kind, key);
  control.id = id;
  control.node = node;
  control.label = info->name;
  control.field = info;
  control.port = unsigned(info - ports(kind).data());
  if (node) {
    control.value = std::make_shared<std::atomic<double>>(graph->find(node)->base[info->field]);
  }
}

sound::sound(
    std::string bytes,
    document::result decoded,
    std::shared_ptr<sample_set> media,
    bool reuse,
    const wave_sources& sources
)
    : samples(std::move(media)), kind(decoded.drum ? device::drum : device::voice),
      linked(reuse), file(std::move(bytes)), waves(sources), graph(std::move(decoded.sound)),
      pads(std::move(decoded.pads)) {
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

bool sound::can_link(std::string_view body, std::size_t reserved) {
  if (body.size() + reserved > limits::file_bytes) {
    return false;
  }
  if (samples->audio.empty()) {
    return true;
  }
  // take the encoded rows once, when the first edit detaches the small
  // document from the original file. until then, keep byte-exact recall.
  if (samples->rows.empty()) {
    samples->rows = document::recording_rows(file);
  }
  constexpr std::string_view key = R"(,"recordings":)";
  const auto linked_size = body.size() + reserved + key.size() + samples->rows.size();
  return !samples->rows.empty() && linked_size <= limits::file_bytes;
}

std::unique_ptr<sound> sound::open(
    std::optional<device> fixed,
    std::string bytes,
    const wave_sources& waves,
    sound* previous,
    const document::table_cache* tables
) {
  if (bytes.size() + waves.reserved() > limits::file_bytes ||
      (previous && !previous->can_link(bytes, waves.reserved()))) {
    return {};
  }
  auto media = previous ? previous->samples : std::make_shared<sample_set>();
  const document::editor_drawings drawings{.previous = tables, .cycles = waves.cycles()};
  auto decoded = previous ? document::snapshot(bytes, media->audio, true, drawings)
                          : document::open(bytes, &media->audio, drawings);
  if (decoded.error || !decoded.sound) {
    return {};
  }
  const auto instrument = decoded.drum ? device::drum : device::voice;
  if (fixed && *fixed != instrument) {
    return {};
  }
  return std::unique_ptr<sound>(new sound(
      std::move(bytes), std::move(decoded), std::move(media), previous != nullptr, waves
  ));
}

std::string sound::save() const {
  std::vector<player::edit> edits;
  for (const auto& p : parameters) {
    if (p.node) {
      edits.push_back(p.current());
    }
  }
  const auto rows = linked ? std::string_view(samples->rows) : std::string_view{};
  return waves.restore(document::update(file, edits, rows, editor_view, waves.reserved()));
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
