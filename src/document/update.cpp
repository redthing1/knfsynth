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

} // namespace

std::string recording_rows(std::string_view bytes) {
  detail::json file(bytes);
  auto rows = get(file.root(), "recordings");
  return rows ? encode(rows) : std::string{};
}

std::string update(
    std::string_view bytes, std::span<const player::edit> edits, std::string_view rows
) {
  if (edits.empty() && rows.empty()) {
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
  if (!changed && rows.empty()) {
    return std::string(bytes);
  }
  auto result = encode(file.root());
  if (!rows.empty()) {
    if (result.empty() || result.back() != '}' || get(file.root(), "recordings")) {
      return {};
    }
    result.pop_back();
    result.append(R"(,"recordings":)");
    result.append(rows);
    result.push_back('}');
  }
  if (result.size() > limits::file_bytes) {
    return {};
  }
  return result;
}
} // namespace knf::document
