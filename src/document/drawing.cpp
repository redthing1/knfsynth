#include "document/reader.hpp"

#include <algorithm>

namespace knf::document::detail {
namespace {

void numbers(reader& r, value list, auto& dst, const char* reason) {
  if (!r.check(yyjson_arr_size(list) == dst.size(), reason)) {
    return;
  }
  unsigned i = 0;
  r.list(list, unsigned(dst.size()), reason, [&](value n) { dst[i++] = r.number(n, reason); });
}

repeat_grid rhythm(reader& r, value data) {
  constexpr auto reason = "Invalid repeat step";
  repeat_grid grid{};
  if (!r.check(yyjson_arr_size(data) == grid.size(), "Invalid repeat grid")) {
    return {};
  }
  unsigned i = 0;
  r.list(data, grid.size(), reason, [&](value entry) {
    auto& step = grid[i++];
    const auto action = string(get(entry, "action"));
    if (action == "rest") {
      step.action = articulation::rest;
    } else if (action == "tie") {
      step.action = articulation::tie;
    } else {
      r.check(action == "hit", reason);
    }
    const double pitch = r.number(get(entry, "pitch"), reason);
    if (r.check(
            std::trunc(pitch) == pitch && std::abs(pitch) <= limits::repeat_shift, reason
        )) {
      step.pitch = int(pitch);
    }
    step.gate = r.integer(get(entry, "gate"), 100, reason);
    step.accent = r.integer(get(entry, "accent"), 127, reason);
  });
  return grid;
}

partial_bank partials(reader& r, value data) {
  constexpr auto reason = "Invalid partial bank";
  partial_bank bank;
  r.list(get(data, "offsets"), limits::partials, reason, [&](value n) {
    bank.offsets.push_back(r.number(n, reason));
  });
  r.list(get(data, "group"), limits::partials, reason, [&](value n) {
    bank.group.push_back(std::uint8_t(r.integer(n, 1, reason)));
  });

  r.list(get(data, "points"), limits::frames, reason, [&](value point) {
    auto& frame = bank.points.emplace_back();
    frame.at = r.number(get(point, "at"), reason);
    frame.levels.resize(bank.offsets.size());
    frame.phases.resize(bank.offsets.size());
    numbers(r, get(point, "levels"), frame.levels, reason);
    numbers(r, get(point, "phases"), frame.phases, reason);
  });
  return bank;
}

} // namespace

drawing_data drawing(reader& r, module_kind kind, value data, assets& media) {
  if (!media.drawings.empty()) {
    if (const auto ref = get(data, "ref")) {
      const auto index =
          r.integer(ref, unsigned(media.drawings.size() - 1), "Invalid drawing reference");
      return media.drawings[index];
    }
  }

  switch (kind) {
  case module_kind::repeat:
    return make_drawing(rhythm(r, data));
  case module_kind::wave: {
    harmonic_frames frames{};
    constexpr auto reason = "Invalid harmonics";
    if (!r.check(yyjson_arr_size(data) == frames.size(), reason)) {
      return {};
    }
    for (unsigned i = 0; i < frames.size(); ++i) {
      numbers(r, yyjson_arr_get(data, i), frames[i], reason);
    }
    return make_drawing(frames);
  }
  case module_kind::body: {
    mode_levels levels{};
    numbers(r, data, levels, "Invalid modes");
    return make_drawing(levels);
  }
  case module_kind::field: {
    noise_field field;
    constexpr auto reason = "Invalid noise field";
    r.list(data, limits::frames, reason, [&](value item) {
      auto& f = field.frames.emplace_back();
      f.at = r.number(get(item, "at"), reason);
      numbers(r, get(item, "bands"), f.bands, reason);
    });
    return make_drawing(std::move(field));
  }
  case module_kind::bank:
    return make_drawing(partials(r, data));
  case module_kind::take:
    return media.resolve(r, data);
  default:
    return {};
  }
}

// packets arrive in order. a reference names an immutable drawing from the
// previous packet, independent of edits made to the currently playing sound.
const char* read_tables(value tables, assets& media, drawing_list& previous) {
  constexpr auto invalid = "Invalid drawing list";
  constexpr auto limit = 3 * limits::parts * limits::chain;
  drawing_list next;
  reader list;
  list.list(tables, limit, invalid, [&](value item) {
    auto& slot = next.emplace_back();
    if (yyjson_is_uint(item)) {
      const auto index = yyjson_get_uint(item);
      if (index < previous.size()) {
        slot = previous[index];
      }
      return;
    }

    reader entry;
    const auto kind = kind_of(item);
    if (kind != module_kind::take) {
      auto shape = drawing(entry, kind, get(item, "data"), media);
      if (!entry.error) {
        slot = std::move(shape);
      }
    }
  });

  // even a rejected graph advances the sender's list. a bad entry keeps
  // its empty slot so later packets can still reuse the other drawings.
  previous = std::move(next);
  if (list.error || std::any_of(previous.begin(), previous.end(), [](const auto& slot) {
        return std::holds_alternative<std::monostate>(slot);
      })) {
    return invalid;
  }
  media.drawings = previous;
  return nullptr;
}
} // namespace knf::document::detail

namespace knf::document {
bool reshape(
    player::instrument& engine,
    node_id id,
    stroke scope,
    std::string_view data,
    const recordings& media
) {
  const auto* loaded = engine.current();
  const auto* spec = loaded ? loaded->find(id) : nullptr;
  if (!spec || catalog::drawing_keys[unsigned(spec->kind())].empty()) {
    return false;
  }

  if (data.empty()) {
    drawing_data empty;
    return engine.exchange_drawing(id, scope, empty);
  }

  detail::json input(data);
  detail::reader decoder;
  detail::assets files{media, {}};
  auto shape = detail::drawing(decoder, spec->kind(), input.root(), files);
  return !decoder.error && engine.exchange_drawing(id, scope, shape);
}
} // namespace knf::document
