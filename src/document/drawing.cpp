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

contour_shape contour(reader& r, value data) {
  constexpr auto reason = "Invalid contour";
  contour_shape shape;
  shape.loop = r.integer(get(data, "loop"), limits::frames - 1, reason);
  auto read = [&](const char* key, auto& points) {
    r.list(get(data, key), limits::frames, reason, [&](value item) {
      auto& point = points.emplace_back();
      point.at = r.number(get(item, "at"), reason);
      point.level = r.number(get(item, "level"), reason);
      if (auto bend = get(item, "bend")) {
        point.bend = r.number(bend, reason);
      }
    });
  };
  read("held", shape.held);
  read("release", shape.release);
  return shape;
}

wavetable cycles(reader& r, value data, const drawing_data* previous) {
  constexpr auto reason = "Invalid wavetable cycle";
  std::vector<wavetable::point> waves;
  r.list(data, limits::frames, reason, [&](value item) {
    const auto samples = get(item, "samples");
    if (!r.check(yyjson_arr_size(samples) == limits::cycle_samples, reason)) {
      return;
    }
    auto& wave = waves.emplace_back();
    wave.at = r.number(get(item, "at"), reason);
    unsigned i = 0;
    r.list(samples, limits::cycle_samples, reason, [&](value n) {
      const double level = r.number(n, reason);
      if (r.check(std::abs(level) <= 1, reason)) {
        wave.samples[i++] = float(level);
      }
    });
  });

  const auto* old = std::get_if<drawing_ptr<wavetable>>(previous);
  return wavetable(waves, old ? old->get() : nullptr);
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

drawing_data drawing(
    reader& r, module_kind kind, value data, assets& media, const drawing_data* previous
) {
  if (!media.drawings.empty()) {
    if (const auto ref = get(data, "ref")) {
      const auto index =
          r.integer(ref, unsigned(media.drawings.size() - 1), "Invalid drawing reference");
      return media.drawings[index];
    }
  }

  switch (kind) {
  case module_kind::contour:
    return make_drawing(contour(r, data));
  case module_kind::repeat:
    return make_drawing(rhythm(r, data));
  case module_kind::table:
    return make_drawing(cycles(r, data, previous));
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
    mode_shape shape;
    if (yyjson_is_arr(data)) {
      numbers(r, data, shape.levels, "Invalid modes");
    } else {
      numbers(r, get(data, "levels"), shape.levels, "Invalid mode levels");
      numbers(r, get(data, "cents"), shape.cents, "Invalid mode tuning");
      numbers(r, get(data, "lengths"), shape.lengths, "Invalid mode lengths");
    }
    return make_drawing(shape);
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

// every batch refers to the last complete list, even when a live gesture
// has replaced a drawing in the playing sound.
void append_tables(value tables, assets& media, drawing_cache& cache) {
  constexpr auto limit = 3 * limits::parts * limits::chain;
  const auto remaining = limit - unsigned(cache.pending.size());
  reader list;
  list.list(tables, remaining, "Invalid drawing list", [&](value item) {
    auto& slot = cache.pending.emplace_back();
    if (yyjson_is_uint(item)) {
      const auto index = yyjson_get_uint(item);
      if (index < cache.current.size()) {
        slot = cache.current[index];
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
  cache.invalid |= list.error != nullptr;
}

const char* read_tables(value tables, assets& media, drawing_cache& cache) {
  append_tables(tables, media, cache);

  // even a rejected graph advances the sender's list. a bad entry keeps
  // its empty slot so later packets can still reuse the other drawings.
  cache.current.swap(cache.pending);
  cache.pending.clear();
  const bool invalid = std::exchange(cache.invalid, false);
  if (invalid || std::ranges::any_of(cache.current, [](const auto& slot) {
        return std::holds_alternative<std::monostate>(slot);
      })) {
    return "Invalid drawing list";
  }
  media.drawings = cache.current;
  return nullptr;
}
} // namespace knf::document::detail

namespace knf::document {
void stage_drawings(std::string_view batch, const recordings& media, drawing_cache& cache) {
  detail::json input(batch);
  detail::assets files{media, {}};
  detail::append_tables(input.root(), files, cache);
}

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
    return engine.replace_drawing(id, scope, empty);
  }

  detail::json input(data);
  detail::reader decoder;
  detail::assets files{media, {}};
  auto shape = detail::drawing(decoder, spec->kind(), input.root(), files, &spec->shape(scope));
  return !decoder.error && engine.replace_drawing(id, scope, shape);
}
} // namespace knf::document
