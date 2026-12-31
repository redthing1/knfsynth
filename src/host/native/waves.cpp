#include "host/native/waves.hpp"

#include "document/reader.hpp"

namespace knf::host {
namespace {
using namespace document::detail;

bool visit_table(value grid, auto visit) {
  const auto frames = [&](value points) {
    auto list = yyjson_arr_iter_with(points);
    while (auto frame = yyjson_arr_iter_next(&list)) {
      if (!visit(get(frame, "samples"))) {
        return false;
      }
    }
    return true;
  };
  if (yyjson_is_arr(grid)) {
    return frames(grid);
  }
  auto rows = yyjson_arr_iter_with(get(grid, "rows"));
  while (auto row = yyjson_arr_iter_next(&rows)) {
    if (!frames(get(row, "frames"))) {
      return false;
    }
  }
  return true;
}

// follow the same frame fields as the editor, in file order. unrelated
// "samples" fields in the document or host view must survive unchanged.
bool visit_samples(value data, auto visit, unsigned depth = 0, bool local = false) {
  if (depth > 128) {
    return false;
  }
  if (yyjson_is_arr(data)) {
    auto list = yyjson_arr_iter_with(data);
    while (auto child = yyjson_arr_iter_next(&list)) {
      if (!visit_samples(child, visit, depth + 1)) {
        return false;
      }
    }
    return true;
  }

  auto fields = yyjson_obj_iter_with(data);
  while (auto key = yyjson_obj_iter_next(&fields)) {
    auto child = yyjson_obj_iter_get_val(key);
    const auto name = string(key);
    if (!yyjson_is_ctn(child) || name == "view" || name == "recordings") {
      continue;
    }
    if (name == "local" || name == "locals") {
      auto strokes = yyjson_obj_iter_with(child);
      while (auto scope = yyjson_obj_iter_next(&strokes)) {
        if (!visit_samples(yyjson_obj_iter_get_val(scope), visit, depth + 1, true)) {
          return false;
        }
      }
      continue;
    }
    const bool table =
        (name == "cycles" || name == "drawing") && kind_of(data) == module_kind::table;
    if (table || (local && name.ends_with(".cycles"))) {
      if (!visit_table(child, visit)) {
        return false;
      }
    } else if (!visit_samples(child, visit, depth + 1)) {
      return false;
    }
  }
  return true;
}
} // namespace

struct wave_sources::row {
  uint64_t id;
  std::string original;
  wavetable::cycle samples;
};

wave_sources::entry wave_sources::read(uint64_t id, value samples) {
  reader decoder;
  auto wave = read_cycle(decoder, samples);
  if (decoder.error) {
    return {};
  }
  return std::make_shared<const row>(row{id, encode(samples), std::move(wave)});
}

bool wave_sources::append(const entry& source) {
  if (!source || source->original.empty()) {
    return false;
  }
  extra += source->original.size() - std::to_string(rows.size()).size();
  rows.push_back(source);
  values.push_back(&source->samples);
  return extra <= limits::file_bytes;
}

wave_sources wave_sources::opened(std::string_view file) {
  wave_sources initial;
  if (file.find(R"("samples")") != text::npos) {
    json tree(file);
    if (!visit_samples(tree.root(), [&](value samples) {
          return initial.append(read(initial.rows.size() + 1, samples));
        })) {
      return {};
    }
  }
  return initial;
}

std::optional<wave_sources> wave_sources::receive(
    value packet, const wave_sources& saved, const wave_sources& draft
) {
  wave_sources next;
  const auto added = get(packet, "waves");
  if (!added) {
    return next;
  }
  if (!yyjson_is_arr(added)) {
    return {};
  }

  std::map<uint64_t, entry> known;
  for (const auto* base : {&saved, &draft}) {
    for (const auto& source : base->rows) {
      known.emplace(source->id, source);
    }
  }

  std::set<uint64_t> unused;
  auto list = yyjson_arr_iter_with(added);
  while (auto item = yyjson_arr_iter_next(&list)) {
    auto key = yyjson_arr_get(item, 0);
    const auto id = yyjson_get_uint(key);
    if (yyjson_arr_size(item) != 2 || !yyjson_is_uint(key) || !id || known.contains(id)) {
      return {};
    }
    auto source = read(id, yyjson_arr_get(item, 1));
    if (!source) {
      return {};
    }
    known.emplace(id, std::move(source));
    unused.insert(id);
  }

  // replace each wire id with a local index. stale ids must fail the entire
  // edit instead of silently selecting a different period.
  const auto resolve = [&](value samples) {
    const auto id = yyjson_get_uint(samples);
    const auto found = known.find(id);
    if (!yyjson_is_uint(samples) || found == known.end() || !next.append(found->second)) {
      return false;
    }
    unused.erase(id);
    return yyjson_set_uint(samples, next.rows.size() - 1);
  };

  const auto type = string(get(packet, "type"));
  const bool preview = type == "audition" && get(packet, "changes");
  const auto body = get(packet, type == "panel" || preview ? "changes" : "file");
  const auto restore = preview ? get(packet, "restore") : nullptr;
  const auto complete =
      visit_samples(body, resolve) && (!restore || visit_samples(restore, resolve));
  if (!complete || !unused.empty() || next.rows.empty()) {
    return {};
  }
  return next;
}

std::string wave_sources::restore(std::string file) const {
  if (rows.empty()) {
    return file;
  }
  json tree(file);
  size_t seen = 0;
  const auto complete = visit_samples(tree.root(), [&](value samples) {
    if (seen >= rows.size() || !yyjson_is_uint(samples) || yyjson_get_uint(samples) != seen) {
      return false;
    }
    const auto& original = rows[seen++]->original;
    return yyjson_set_raw(samples, original.data(), original.size());
  });
  return complete && seen == rows.size() ? encode(tree.root()) : std::string{};
}
} // namespace knf::host
