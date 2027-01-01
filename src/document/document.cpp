#include "document/reader.hpp"

namespace knf::document {
namespace {

result read_file(
    std::string_view bytes,
    bool play,
    recordings* collected,
    const recordings* previous = nullptr,
    editor_material material = {},
    std::string* converted = nullptr
) {
  using namespace detail;
  constexpr auto invalid = "Invalid instrument file";
  json file(bytes);
  auto current = convert_layout(file.root());
  if (!current.empty()) {
    file = json(current);
  }
  const auto root = file.root();
  if (!yyjson_is_obj(root)) {
    return {{}, invalid};
  }

  reader decoder;
  result out;
  recordings loaded;
  if (auto items = get(root, "recordings")) {
    if (previous) {
      return {{}, "Unexpected recording data"};
    }
    read_recordings(decoder, items, loaded, play || collected, material.samples);
    if (decoder.error) {
      return {{}, decoder.error};
    }
  }

  assets media{previous ? *previous : loaded, {}};
  media.previous = material.previous;
  media.drawings = material.supplied;
  media.cycles = material.cycles;
  const bool pair = string(get(root, "format")) == "KNF A/B";
  out.sides = pair ? 2 : 1;
  const auto sides = get(root, "sides");
  if (pair) {
    constexpr auto issue = "Invalid comparison";
    out.active = decoder.integer(get(root, "active"), 1, issue);
    if (decoder.integer(get(root, "version"), 1, issue) != 1 || decoder.error ||
        yyjson_arr_size(sides) != 2) {
      return {{}, issue};
    }
    const auto device = [&](unsigned i) {
      return string(get(yyjson_arr_get(sides, i), "device"));
    };
    if (device(0) != device(1)) {
      return {{}, "Mixed instruments in comparison"};
    }
  } else if (sides || get(root, "format")) {
    return {{}, invalid};
  }

  for (unsigned i = 0; i < out.sides; ++i) {
    const auto patch = pair ? yyjson_arr_get(sides, i) : root;
    side graph(media);
    const bool active = i == out.active;
    if (active) {
      out.drum = string(get(patch, "device")) == "Drum";
    }
    draft decoded;
    graph.read(patch, decoded, active ? &out : nullptr);
    if (graph.error) {
      return {{}, graph.error};
    }
    const auto* error = play && active ? decoded.prepare(out.sound) : decoded.validate();
    if (error) {
      return {{}, error};
    }
  }
  if (media.referenced.size() != media.available.size()) {
    return {{}, "Unreferenced recording"};
  }
  if (collected) {
    *collected = std::move(loaded);
  }
  if (converted) {
    *converted = std::move(current);
  }
  return out;
}

} // namespace

result open(std::string_view bytes, recordings* collected, editor_material material) {
  return read_file(bytes, true, collected, nullptr, material);
}

result snapshot(
    std::string_view bytes, const recordings& media, bool play, editor_material material
) {
  return read_file(bytes, play, nullptr, &media, material);
}

const char* validate(std::string_view bytes, recordings* collected, std::string* converted) {
  return read_file(bytes, false, collected, nullptr, {}, converted).error;
}

const char* draft::decode(
    std::string_view bytes, const recordings& available, drawing_cache& cache
) {
  detail::json packet(bytes);
  const auto root = packet.root();
  detail::assets media{available, {}};
  media.parked_outlets_only = true;
  if (const auto* error = detail::read_tables(detail::get(root, "drawings"), media, cache)) {
    return error;
  }

  detail::side graph(media);
  graph.read(detail::get(root, "patch"), *this);
  return graph.error;
}

constexpr auto invalid_routing = "Invalid module or signal routing";

const char* draft::prepare(std::unique_ptr<player::program>& ready, double rate) {
  ready = player::program::prepare(std::move(sound), std::move(preview), rate);
  return ready ? nullptr : invalid_routing;
}

const char* draft::validate() {
  const bool valid = player::program::validate(std::move(sound), std::move(preview));
  return valid ? nullptr : invalid_routing;
}

const char* read_phrase(std::string_view bytes, phrase& out) {
  return detail::read_phrase(detail::json(bytes).root(), out);
}
} // namespace knf::document
