#include "document/reader.hpp"

#include <algorithm>
#include <utility>

namespace knf::document::detail {
namespace {

bool append(
    drawing_batch& batch,
    module_kind kind,
    value data,
    assets& media,
    const drawing_data* previous = nullptr
) {
  reader decoder;
  const auto index = batch.entries.size();
  auto& slot = batch.entries.emplace_back();
  if (kind == module_kind::table) {
    auto wave = cycles(decoder, data, previous);
    if (!decoder.error) {
      batch.work.emplace_back(index, std::move(wave));
    }
  } else {
    auto shape = drawing(decoder, kind, data, media);
    if (!decoder.error) {
      slot = std::move(shape);
    }
  }
  return !decoder.error;
}

} // namespace

// every batch refers to the last complete list, even when a live gesture
// has replaced a drawing in the playing sound.
void append_tables(value tables, assets& media, drawing_cache& cache) {
  const auto used = unsigned(cache.pending.entries.size());
  const auto remaining = drawing_batch::limit - std::min(used, drawing_batch::limit);
  reader list;
  list.list(tables, remaining, "Invalid drawing list", [&](value item) {
    if (yyjson_is_uint(item)) {
      auto& slot = cache.pending.entries.emplace_back();
      const auto index = yyjson_get_uint(item);
      if (index < cache.current.size()) {
        slot = cache.current[index];
      }
      return;
    }

    const auto kind = kind_of(item);
    if (unsigned(kind) >= std::size(catalog::drawing_keys) ||
        catalog::drawing_keys[unsigned(kind)] == "asset") {
      cache.pending.entries.emplace_back();
    } else {
      append(cache.pending, kind, get(item, "data"), media);
    }
  });
  cache.invalid |= list.error != nullptr;
}

const char* read_tables(value tables, assets& media, drawing_cache& cache) {
  append_tables(tables, media, cache);

  // even a rejected graph advances the sender's list. a bad entry keeps
  // its empty slot so later packets can still reuse the other drawings.
  cache.pending.finish();
  cache.current.swap(cache.pending.entries);
  cache.pending.entries.clear();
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

// one adjacent spectral pair needs several transforms. the budget counts
// work, independent of the number or placement of edited frames.
bool drawing_batch::advance(unsigned budget) {
  while (!work.empty()) {
    auto& [index, wave] = work.back();
    while (!wave.done()) {
      if (!budget) {
        return false;
      }
      const unsigned cost = wave.cost();
      wave.advance();
      budget -= std::min(cost, budget);
    }
    entries[index] = make_drawing(std::move(wave).complete());
    work.pop_back();
  }
  return true;
}

void drawing_batch::finish() {
  while (!advance(4096)) {
  }
}

bool stage_edit(
    drawing_batch& batch,
    const player::instrument& engine,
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
    batch.entries.emplace_back();
    return true;
  }

  detail::json input(data);
  detail::assets files{media, {}};
  return detail::append(batch, spec->kind(), input.root(), files, &spec->shape(scope));
}

} // namespace knf::document
