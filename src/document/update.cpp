#include "document/json.hpp"

namespace knf::document {
namespace {
using namespace detail;

value active_side(value root) {
  if (auto pair = get(root, "sides")) {
    return yyjson_arr_get(pair, yyjson_get_num(get(root, "active")) == 1 ? 1 : 0);
  }
  return root;
}

value published_macro(value patch, node_id id) {
  const auto key = "n" + std::to_string(id);
  auto slots = yyjson_arr_iter_with(get(patch, "automation"));
  while (auto assigned = yyjson_arr_iter_next(&slots)) {
    if (string(assigned) != key) {
      continue;
    }
    auto mods = yyjson_arr_iter_with(get(patch, "mods"));
    while (auto mod = yyjson_arr_iter_next(&mods)) {
      if (string(get(mod, "id")) == key) {
        return mod;
      }
    }
  }
  return nullptr;
}

bool change(value patch, const player::edit& edit, bool& changed) {
  if (edit.scope != stroke::shared || !edit.value) {
    return false;
  }
  const bool main = edit.id == ids::main;
  const auto fields = ports(main ? module_kind::main : module_kind::macro);
  if (edit.port >= fields.size() || !accepts(fields[edit.port], *edit.value)) {
    return false;
  }
  const auto node = main ? get(patch, "main") : published_macro(patch, edit.id);
  const auto field = get(node, fields[edit.port].key);
  if (!yyjson_is_num(field)) {
    return false;
  }
  if (yyjson_get_num(field) == *edit.value) {
    return true;
  }
  changed = true;
  return yyjson_set_real(field, *edit.value);
}

std::string with_view(value root, text view) {
  json next(view);
  if (!yyjson_is_obj(next.root())) {
    return {};
  }
  std::unique_ptr<yyjson_mut_doc, decltype(&yyjson_mut_doc_free)> doc(
      yyjson_mut_doc_new(nullptr), &yyjson_mut_doc_free
  );
  if (!doc) {
    return {};
  }

  auto* body = yyjson_val_mut_copy(doc.get(), root);
  auto* key = yyjson_mut_str(doc.get(), "view");
  auto* state = yyjson_val_mut_copy(doc.get(), next.root());
  if (!body || !key || !state || !yyjson_mut_obj_put(body, key, state)) {
    return {};
  }
  std::size_t length{};
  std::unique_ptr<char, decltype(&std::free)> out(
      yyjson_mut_val_write(body, YYJSON_WRITE_NOFLAG, &length), &std::free
  );
  return out ? std::string(out.get(), length) : std::string{};
}

} // namespace

std::string recording_rows(std::string_view bytes) {
  detail::json file(bytes);
  auto rows = get(file.root(), "recordings");
  return rows ? encode(rows) : std::string{};
}

std::string update(
    std::string_view bytes,
    std::span<const player::edit> edits,
    std::string_view rows,
    std::string_view view,
    std::size_t reserved
) {
  if (edits.empty() && rows.empty() && view.empty()) {
    return std::string(bytes);
  }
  detail::json file(bytes);
  const auto active = active_side(file.root());
  bool changed = false;
  for (const auto& edit : edits) {
    if (!change(active, edit, changed)) {
      return {};
    }
  }
  if (!changed && rows.empty() && view.empty()) {
    return std::string(bytes);
  }
  constexpr text recording_key = R"(,"recordings":)";
  std::string result;
  if (!view.empty()) {
    result = with_view(file.root(), view);
  }
  // optional navigation must never crowd audio data out of a large project.
  const auto extra = reserved + (rows.empty() ? 0 : rows.size() + recording_key.size());
  if (result.empty() || result.size() + extra > limits::file_bytes) {
    result = encode(file.root());
  }
  if (!rows.empty()) {
    if (result.empty() || result.back() != '}' || get(file.root(), "recordings")) {
      return {};
    }
    result.pop_back();
    result.append(recording_key);
    result.append(rows);
    result.push_back('}');
  }
  if (result.size() + reserved > limits::file_bytes) {
    return {};
  }
  return result;
}
} // namespace knf::document
