#pragma once

#include "document/reader.hpp"

namespace knf::document::detail {
using item = yyjson_mut_val*;

item field(item, const char*);
item take(item, const char*);
text label(item);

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

// only files with an earlier layout pass through this editor. the current
// document reader validates the result, including all rewritten references.
struct conversion {
  yyjson_mut_doc* doc;
  unsigned serial;
  bool valid{true};

  std::string next();
  void rename(item entry, text id, text tail = {});
  item append(
      item array, const std::string& id, const char* kind, const char* name, int on = 1
  );
  void restore(item patch, item model, std::initializer_list<text> keys);

  void references(item patch, item view, unsigned side, bool active, auto control) {
    auto path = [&](item p) { control(p, nullptr); };
    auto route = [&](item edge) { control(field(edge, "to"), field(edge, "key")); };
    each(field(patch, "links"), route);
    locals(field(patch, "local"), path);
    each(field(patch, "automation"), path);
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

  bool returns(item patch, item view, unsigned side, bool active);
  bool wires(item patch, item view, unsigned side, bool active);
};

} // namespace knf::document::detail
