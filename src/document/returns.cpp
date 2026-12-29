#include "document/conversion.hpp"

namespace knf::document::detail {
namespace {
struct return_layout {
  explicit return_layout(conversion& c) : file(c) {}

  conversion& file;
  const std::string mixer{file.next()}, lane{file.next()}, delay{file.next()};
  bool needed{};
  std::map<std::pair<text, text>, std::vector<address>> sends;

  void control(item target, item key) {
    const auto path = label(target);
    const auto dot = key ? text::npos : path.find('.');
    if (path.size() > limits::name || (!key && dot == text::npos)) {
      return;
    }
    const auto id = path.substr(0, dot);
    const auto port = key ? label(key) : path.substr(dot + 1);
    if (id == "echo") {
      needed = true;
      file.rename(target, delay, key ? text{} : path.substr(dot));
    } else if (port == "send" || port == "high") {
      sends[{id, port}].push_back({target, key});
    }
  }

  void focus(item view) {
    auto move = [&](item id) {
      if (label(id) == "echo") {
        file.rename(id, delay);
      }
    };
    move(field(view, "focus"));
    move(field(field(view, "group"), "back"));
    for (auto key : {"kept", "slots", "detail"}) {
      each(field(view, key), move);
    }
  }

  void send(item part, item wave = nullptr) {
    const auto source = wave ? wave : field(part, "amp");
    const auto key = wave ? "high" : "send";
    const auto level = take(source, key);
    const auto id = label(field(source, "id"));
    if (!yyjson_mut_is_num(level) ||
        !accepts(*port(module_kind::feed, "level"), yyjson_mut_get_num(level)) || id.empty()) {
      file.valid = false;
      return;
    }
    if (!yyjson_mut_get_num(level) && !sends.contains({id, key})) {
      return;
    }
    needed = true;
    auto list = field(part, "sends");
    if (!list) {
      list = yyjson_mut_obj_add_arr(file.doc, part, "sends");
    }
    const auto target = file.next();
    const auto feed = file.append(list, target, "feed", "Send");
    file.valid &= yyjson_mut_obj_add_val(file.doc, feed, "level", level) &&
                  yyjson_mut_obj_add_strcpy(file.doc, feed, "to", lane.c_str());
    if (wave) {
      file.valid &= yyjson_mut_obj_add_strn(file.doc, feed, "from", id.data(), id.size()) &&
                    yyjson_mut_obj_add_str(file.doc, feed, "outlet", "band");
    }
    for (const auto& [ref, port] : sends[{id, key}]) {
      file.rename(ref, target, port ? text{} : ".level");
      if (port) {
        file.valid &= yyjson_mut_set_str(port, "level");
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
          file.restore(patch, wave, {"high"});
        }
      });
    });

    // a silent send can still be playable from a modulation, stroke or strip.
    file.references(patch, view, side, active, [&](item target, item key) {
      control(target, key);
    });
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
    if (!file.valid || !needed) {
      return file.valid;
    }

    if (active) {
      focus(view);
    }
    const auto groups = file.append(field(patch, "bus"), mixer, "groups", "Returns");
    const auto lanes = yyjson_mut_obj_add_arr(file.doc, groups, "lanes");
    const auto on = field(echo, "on");
    const auto path = file.append(lanes, lane, "lane", "Echo", int(yyjson_mut_get_num(on)));
    const auto fx = yyjson_mut_obj_add_arr(file.doc, path, "fx");
    file.rename(field(echo, "id"), delay);
    return file.valid && file.serial <= limits::serial &&
           yyjson_mut_set_uint(field(patch, "serial"), file.serial) &&
           yyjson_mut_obj_add_int(file.doc, groups, "mix", 100) &&
           yyjson_mut_obj_add_int(file.doc, path, "level", 100) &&
           yyjson_mut_set_str(field(echo, "name"), "Delay") && yyjson_mut_set_int(on, 1) &&
           yyjson_mut_obj_add_int(file.doc, echo, "mix", 100) &&
           yyjson_mut_arr_append(fx, echo);
  }
};

} // namespace

bool conversion::returns(item patch, item view, unsigned side, bool active) {
  return return_layout{*this}.run(patch, view, side, active);
}

} // namespace knf::document::detail
