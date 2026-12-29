#include "document/conversion.hpp"

#include <algorithm>
#include <charconv>

namespace knf::document::detail {
item field(item object, const char* key) {
  return yyjson_mut_obj_get(object, key);
}

item take(item object, const char* key) {
  // removing a duplicate would silently discard one of its values.
  const auto size = yyjson_mut_obj_size(object);
  auto result = yyjson_mut_obj_remove_key(object, key);
  return yyjson_mut_obj_size(object) + 1 == size ? result : nullptr;
}

text label(item str) {
  return yyjson_mut_is_str(str) ? text(yyjson_mut_get_str(str), yyjson_mut_get_len(str))
                                : text{};
}

std::string conversion::next() {
  // charconv keeps the web build independent of formatted I/O.
  char id[12]{'n'};
  const auto end = std::to_chars(id + 1, std::end(id), ++serial).ptr;
  return {id, end};
}

void conversion::rename(item entry, text id, text tail) {
  std::string name(id.size() + tail.size(), 0);
  const auto end = std::copy(id.begin(), id.end(), name.begin());
  std::copy(tail.begin(), tail.end(), end);
  // replacement strings must outlive both side conversions.
  const auto copy = yyjson_mut_strncpy(doc, name.data(), name.size());
  valid &= copy && yyjson_mut_set_strn(entry, yyjson_mut_get_str(copy), name.size());
}

item conversion::append(
    item array, const std::string& id, const char* kind, const char* name, int on
) {
  const auto node = yyjson_mut_obj(doc);
  valid &= yyjson_mut_arr_append(array, node) &&
           yyjson_mut_obj_add_strcpy(doc, node, "id", id.c_str()) &&
           yyjson_mut_obj_add_str(doc, node, "kind", kind) &&
           yyjson_mut_obj_add_str(doc, node, "name", name) &&
           yyjson_mut_obj_add_int(doc, node, "on", on);
  return node;
}

void conversion::restore(item patch, item model, std::initializer_list<text> keys) {
  const auto moves = [&](text key) { return std::ranges::find(keys, key) != keys.end(); };
  const auto id = label(field(model, "id"));
  std::set<text> moved;
  auto routes = yyjson_mut_arr_iter_with(field(model, "parked"));
  while (auto route = yyjson_mut_arr_iter_next(&routes)) {
    if (moves(label(field(route, "key")))) {
      moved.insert(label(field(route, "id")));
      valid &=
          label(field(route, "to")) == id &&
          yyjson_mut_arr_append(field(patch, "links"), yyjson_mut_arr_iter_remove(&routes));
    }
  }

  const auto local = field(patch, "local");
  auto scopes = yyjson_mut_obj_iter_with(field(model, "locals"));
  while (auto scope = yyjson_mut_obj_iter_next(&scopes)) {
    const auto name = label(scope);
    const auto source = yyjson_mut_obj_iter_get_val(scope);
    auto target = yyjson_mut_obj_getn(local, name.data(), name.size());
    auto edits = yyjson_mut_obj_iter_with(source);
    while (auto key = yyjson_mut_obj_iter_next(&edits)) {
      const auto path = label(key);
      const auto node = path.substr(0, path.find('.'));
      if (!moved.contains(node) &&
          !(node == id && path.size() > node.size() && moves(path.substr(node.size() + 1)))) {
        continue;
      }
      if (!target) {
        target = yyjson_mut_obj(doc);
        valid &=
            yyjson_mut_obj_add(local, yyjson_mut_strn(doc, name.data(), name.size()), target);
      }
      valid &= yyjson_mut_obj_add(target, key, yyjson_mut_obj_iter_remove(&edits));
    }
    if (!yyjson_mut_obj_size(source)) {
      yyjson_mut_obj_iter_remove(&scopes);
    }
  }
}

std::string convert_layout(value root) {
  const auto sides = get(root, "sides");
  if (!get(root, "echo") && !get(yyjson_arr_get(sides, 0), "echo") &&
      !get(yyjson_arr_get(sides, 1), "echo")) {
    return {};
  }
  if (sides && (yyjson_arr_size(sides) != 2 || get(root, "echo") ||
                string(get(root, "format")) != "KNF A/B")) {
    return {};
  }
  std::unique_ptr<yyjson_mut_doc, decltype(&yyjson_mut_doc_free)> doc(
      yyjson_mut_doc_new(nullptr), &yyjson_mut_doc_free
  );
  const auto body = yyjson_val_mut_copy(doc.get(), root);
  if (!body) {
    return {};
  }

  for (unsigned i = 0; i < (sides ? 2u : 1u); ++i) {
    const auto patch = sides ? yyjson_mut_arr_get(field(body, "sides"), i) : body;
    if (!field(patch, "echo")) {
      continue;
    }
    const auto count = yyjson_mut_get_num(field(patch, "serial"));
    const bool active = !sides || i == yyjson_mut_get_num(field(body, "active"));
    if (yyjson_mut_get_num(field(patch, "version")) != 1 || count < 1 ||
        count > limits::serial || std::trunc(count) != count ||
        !conversion{doc.get(), unsigned(count)}.returns(
            patch, field(body, "view"), i, active
        )) {
      return {};
    }
  }

  std::size_t length{};
  std::unique_ptr<char, decltype(&std::free)> out(
      yyjson_mut_val_write(body, YYJSON_WRITE_NOFLAG, &length), &std::free
  );
  return out && length <= limits::file_bytes ? std::string(out.get(), length) : std::string{};
}
} // namespace knf::document::detail
