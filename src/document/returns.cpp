#include "document/reader.hpp"

#include <algorithm>
#include <charconv>

namespace knf::document::detail {
namespace {
using item = yyjson_mut_val*;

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

void each(item array, auto visit) {
  auto it = yyjson_mut_arr_iter_with(array);
  while (auto entry = yyjson_mut_arr_iter_next(&it)) {
    visit(entry);
  }
}

void locals(item scopes, auto visit) {
  auto strokes = yyjson_mut_obj_iter_with(scopes);
  while (auto key = yyjson_mut_obj_iter_next(&strokes)) {
    auto entries = yyjson_mut_obj_iter_with(yyjson_mut_obj_iter_get_val(key));
    while (auto path = yyjson_mut_obj_iter_next(&entries)) {
      visit(path);
    }
  }
}

// a route stores two fields. strips and stroke exceptions store one dotted path.
struct address {
  item target;
  item key{};
};

struct conversion {
  yyjson_mut_doc* doc;
  unsigned serial;
  const std::string mixer, lane, delay;
  bool needed{}, valid{true};
  std::map<std::pair<text, text>, std::vector<address>> sends;

  std::string next() {
    // charconv keeps the web build independent of formatted I/O.
    char id[12]{'n'};
    const auto end = std::to_chars(id + 1, std::end(id), ++serial).ptr;
    return {id, end};
  }

  conversion(yyjson_mut_doc* doc, unsigned serial)
      : doc(doc), serial(serial), mixer(next()), lane(next()), delay(next()) {}

  void rename(item entry, text id, text tail = {}) {
    std::string name(id.size() + tail.size(), 0);
    const auto end = std::copy(id.begin(), id.end(), name.begin());
    std::copy(tail.begin(), tail.end(), end);
    // replacement strings must outlive both side conversions.
    const auto copy = yyjson_mut_strncpy(doc, name.data(), name.size());
    valid &= copy && yyjson_mut_set_strn(entry, yyjson_mut_get_str(copy), name.size());
  }

  void control(item target, item key = nullptr) {
    const auto path = label(target);
    const auto dot = key ? text::npos : path.find('.');
    if (path.size() > limits::name || (!key && dot == text::npos)) {
      return;
    }
    const auto id = path.substr(0, dot);
    const auto port = key ? label(key) : path.substr(dot + 1);
    if (id == "echo") {
      needed = true;
      rename(target, delay, key ? text{} : path.substr(dot));
    } else if (port == "send" || port == "high") {
      sends[{id, port}].push_back({target, key});
    }
  }

  void references(item patch, item view, unsigned side, bool active) {
    auto path = [&](item p) { control(p); };
    auto route = [&](item edge) { control(field(edge, "to"), field(edge, "key")); };
    each(field(patch, "links"), route);
    locals(field(patch, "local"), path);
    each(field(patch, "views"), [&](item strip) { each(field(strip, "fields"), path); });

    // the window stores strips for both sides but only the visible side's focus.
    each(field(view, "strips"), [&](item strip) {
      if (label(field(strip, "scope")).starts_with(side ? "1-" : "0-")) {
        each(field(strip, "paths"), path);
      }
    });
    if (active) {
      route(field(view, "follow"));
      each(field(field(view, "group"), "paths"), path);
    }
  }

  void focus(item view) {
    auto move = [&](item id) {
      if (label(id) == "echo") {
        rename(id, delay);
      }
    };
    move(field(view, "focus"));
    move(field(field(view, "group"), "back"));
    for (auto key : {"kept", "slots", "detail"}) {
      each(field(view, key), move);
    }
  }

  item append(
      item array, const std::string& id, const char* kind, const char* name, int on = 1
  ) {
    const auto node = yyjson_mut_obj(doc);
    valid &= yyjson_mut_arr_append(array, node) &&
             yyjson_mut_obj_add_strcpy(doc, node, "id", id.c_str()) &&
             yyjson_mut_obj_add_str(doc, node, "kind", kind) &&
             yyjson_mut_obj_add_str(doc, node, "name", name) &&
             yyjson_mut_obj_add_int(doc, node, "on", on);
    return node;
  }

  void send(item part, item wave = nullptr) {
    const auto source = wave ? wave : field(part, "amp");
    const auto key = wave ? "high" : "send";
    const auto level = take(source, key);
    const auto id = label(field(source, "id"));
    if (!yyjson_mut_is_num(level) ||
        !accepts(*port(module_kind::feed, "level"), yyjson_mut_get_num(level)) || id.empty()) {
      valid = false;
      return;
    }
    if (!yyjson_mut_get_num(level) && !sends.contains({id, key})) {
      return;
    }
    needed = true;
    auto list = field(part, "sends");
    if (!list) {
      list = yyjson_mut_obj_add_arr(doc, part, "sends");
    }
    const auto target = next();
    const auto feed = append(list, target, "feed", "Send");
    valid &= yyjson_mut_obj_add_val(doc, feed, "level", level) &&
             yyjson_mut_obj_add_strcpy(doc, feed, "to", lane.c_str());
    if (wave) {
      valid &= yyjson_mut_obj_add_strn(doc, feed, "from", id.data(), id.size()) &&
               yyjson_mut_obj_add_str(doc, feed, "outlet", "band");
    }
    for (const auto& [ref, port] : sends[{id, key}]) {
      rename(ref, target, port ? text{} : ".level");
      if (port) {
        valid &= yyjson_mut_set_str(port, "level");
      }
    }
  }

  // the send belongs to the part even while the source's band outlet is dormant.
  void restore(item patch, item wave) {
    const auto id = label(field(wave, "id"));
    std::set<text> moved;
    auto routes = yyjson_mut_arr_iter_with(field(wave, "parked"));
    while (auto route = yyjson_mut_arr_iter_next(&routes)) {
      if (label(field(route, "key")) == "high") {
        moved.insert(label(field(route, "id")));
        valid &=
            label(field(route, "to")) == id &&
            yyjson_mut_arr_append(field(patch, "links"), yyjson_mut_arr_iter_remove(&routes));
      }
    }

    const auto local = field(patch, "local");
    auto scopes = yyjson_mut_obj_iter_with(field(wave, "locals"));
    while (auto scope = yyjson_mut_obj_iter_next(&scopes)) {
      const auto name = label(scope);
      const auto source = yyjson_mut_obj_iter_get_val(scope);
      auto target = yyjson_mut_obj_getn(local, name.data(), name.size());
      auto edits = yyjson_mut_obj_iter_with(source);
      while (auto key = yyjson_mut_obj_iter_next(&edits)) {
        const auto path = label(key);
        const auto node = path.substr(0, path.find('.'));
        if (!moved.contains(node) && !(node == id && path.substr(node.size()) == ".high")) {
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

  bool settings(item echo) {
    if (label(field(echo, "id")) != "echo" || label(field(echo, "kind")) != "echo" ||
        !yyjson_mut_is_str(field(echo, "name")) || field(echo, "mix")) {
      return false;
    }
    for (const auto& port : ports(module_kind::echo)) {
      const auto value = yyjson_mut_obj_getn(echo, port.key.data(), port.key.size());
      if (port.key == "mix" || (!value && port.optional)) {
        continue;
      }
      const double n = yyjson_mut_get_num(value);
      if (!yyjson_mut_is_num(value) || !accepts(port, n)) {
        return false;
      }
      // the old return started at -7 dB. its bypass now belongs to the lane.
      const double initial = port.key == "level" ? -7 : port.initial;
      needed |= port.key != "on" && n != initial;
    }
    return true;
  }

  bool run(item patch, item view, unsigned side, bool active) {
    const auto echo = take(patch, "echo");
    const auto parts = field(patch, "parts");
    if (!settings(echo) || !yyjson_mut_is_arr(parts) ||
        yyjson_mut_arr_size(parts) > limits::parts || !yyjson_mut_is_arr(field(patch, "bus"))) {
      return false;
    }

    each(parts, [&](item part) {
      each(field(part, "sources"), [&](item source) {
        if (auto wave = field(field(source, "variants"), "wave")) {
          restore(patch, wave);
        }
      });
    });

    // a silent send can still be playable from a modulation, stroke or strip.
    references(patch, view, side, active);
    each(parts, [&](item part) {
      send(part);
      each(field(part, "sources"), [&](item source) {
        if (label(field(source, "kind")) == "wave") {
          send(part, source);
        } else if (auto wave = field(field(source, "variants"), "wave")) {
          send(part, wave);
        }
      });
    });
    if (!valid || !needed) {
      return valid;
    }

    if (active) {
      focus(view);
    }
    const auto groups = append(field(patch, "bus"), mixer, "groups", "Returns");
    const auto lanes = yyjson_mut_obj_add_arr(doc, groups, "lanes");
    const auto on = field(echo, "on");
    const auto path = append(lanes, lane, "lane", "Echo", int(yyjson_mut_get_num(on)));
    const auto fx = yyjson_mut_obj_add_arr(doc, path, "fx");
    rename(field(echo, "id"), delay);
    return valid && serial <= limits::serial &&
           yyjson_mut_set_uint(field(patch, "serial"), serial) &&
           yyjson_mut_obj_add_int(doc, groups, "mix", 100) &&
           yyjson_mut_obj_add_int(doc, path, "level", 100) &&
           yyjson_mut_set_str(field(echo, "name"), "Delay") && yyjson_mut_set_int(on, 1) &&
           yyjson_mut_obj_add_int(doc, echo, "mix", 100) && yyjson_mut_arr_append(fx, echo);
  }
};
} // namespace

std::string convert_returns(value root) {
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
        !conversion(doc.get(), unsigned(count)).run(patch, field(body, "view"), i, active)) {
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
