#include "host/native/session.hpp"

#include <utility>

namespace knf::host {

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
    const auto& target = *port(module_kind::main, key);
    parameters[index++] = parameter(id, ids::main, module_kind::main, target, *graph);
  }

  for (unsigned i = 0; i < decoded.automation.size(); ++i) {
    const auto& slot = decoded.automation[i];
    auto& control = parameters[index++];
    const auto number = std::to_string(i + 1);
    const auto kind = slot.id ? slot.kind : module_kind::macro;
    const auto& field = slot.id ? *slot.field : *port(kind, "value");
    control = parameter(101 + i, slot.id, kind, field, *graph);
    if (kind == module_kind::macro) {
      // Narrow track controls should show the patch's name first.
      control.label =
          slot.id ? slot.name + " [" + number + "]" : "Macro " + number + " · Unassigned";
    } else {
      auto title = "Slot " + number + " · ";
      if (!slot.part.empty() && slot.part != slot.name) {
        title += slot.part + " · ";
      }
      control.label = title + slot.name + " · " + control.label;
    }
  }
}

bool sound::same_device(const document::result& other) const noexcept {
  return !other.error && other.drum == (kind == device::drum);
}

bool sound::matches(const document::result& other) const noexcept {
  if (!same_device(other)) {
    return false;
  }
  for (unsigned i = 0; i < other.automation.size(); ++i) {
    const auto& slot = other.automation[i];
    const auto& prior = parameters[std::size(outputs) + i];
    if (slot.id != prior.node || (slot.id && slot.field != prior.field)) {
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
    document::editor_material material
) {
  if (bytes.size() + waves.reserved() > limits::file_bytes ||
      (previous && !previous->can_link(bytes, waves.reserved()))) {
    return {};
  }
  auto media = previous ? previous->samples : std::make_shared<sample_set>();
  material.cycles = waves.cycles();
  auto decoded = previous ? document::snapshot(bytes, media->audio, true, material)
                          : document::open(bytes, &media->audio, material);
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
