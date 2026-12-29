#include "document/conversion.hpp"

namespace knf::document::detail {
namespace {

struct outlet {
  item part{};
  item link{}, depth{};
  text to;
  text parked;
  std::vector<address> controls;
};

bool oscillator(item model) {
  const auto name = label(field(model, "kind"));
  const auto names = std::span{catalog::kind_names};
  const auto kind = std::ranges::find(names, name);
  return kind != names.end() && is_oscillator(module_kind(kind - names.begin()));
}

bool read_model(item model, outlet& out) {
  const auto endpoint = take(model, "to");
  if (endpoint && !yyjson_mut_is_str(endpoint)) {
    return false;
  }
  if (!oscillator(model)) {
    return label(endpoint).empty() && !field(model, "link") && !field(model, "depth");
  }

  const auto link = take(model, "link");
  const auto depth = take(model, "depth");
  if (!yyjson_mut_is_num(link) || !yyjson_mut_is_num(depth) ||
      !accepts(*port(module_kind::wire, "link"), yyjson_mut_get_num(link)) ||
      !accepts(*port(module_kind::wire, "depth"), yyjson_mut_get_num(depth))) {
    return false;
  }

  // earlier exchanges left default controls in the inactive oscillator.
  if (!out.link || !label(endpoint).empty()) {
    out.to = label(endpoint);
    out.link = link;
    out.depth = depth;
  }
  return true;
}

} // namespace

bool conversion::wires(item patch, item view, unsigned side, bool active) {
  std::map<text, outlet> ports;
  each(field(patch, "parts"), [&](item part) {
    each(field(part, "sources"), [&](item source) {
      if (!field(source, "to") && !field(source, "link")) {
        return;
      }
      const auto id = label(field(source, "id"));
      auto& output = ports[id];
      if (output.part || id.empty() || field(part, "wires")) {
        valid = false;
        return;
      }
      output.part = part;
      valid &= read_model(source, output);

      auto variants = yyjson_mut_obj_iter_with(field(source, "variants"));
      while (auto key = yyjson_mut_obj_iter_next(&variants)) {
        const auto model = yyjson_mut_obj_iter_get_val(key);
        const auto incoming = take(model, "outgoing");
        if (!yyjson_mut_is_arr(incoming) ||
            (yyjson_mut_arr_size(incoming) && !oscillator(model))) {
          valid = false;
          return;
        }
        each(incoming, [&](item from) {
          auto& sender = ports[label(from)];
          if (!sender.parked.empty()) {
            valid = false;
          }
          sender.parked = id;
        });
        valid &= read_model(model, output);
        restore(patch, model, {"link", "depth"});
      }
    });
  });
  if (!valid || ports.empty()) {
    return valid;
  }

  references(patch, view, side, active, [&](item ref, item key) {
    const auto path = label(ref);
    const auto dot = key ? text::npos : path.find('.');
    if (!key && dot == text::npos) {
      return;
    }
    const auto port = key ? label(key) : path.substr(dot + 1);
    const auto it = ports.find(path.substr(0, dot));
    if (it != ports.end() && (port == "link" || port == "depth")) {
      it->second.controls.push_back({ref, key});
    }
  });

  for (auto& [from, output] : ports) {
    if (!output.part) {
      return false;
    }
    if (!output.link) {
      continue;
    }

    // an edit made while the receiver was parked wins. an unpatched depth
    // can still be played by an assignment, host slot or stroke.
    const auto to = output.to.empty() ? output.parked : output.to;
    if (to.empty() && output.controls.empty() && !yyjson_mut_get_num(output.link) &&
        yyjson_mut_get_num(output.depth) == port(module_kind::wire, "depth")->initial) {
      continue;
    }
    auto list = field(output.part, "wires");
    if (!list) {
      list = yyjson_mut_obj_add_arr(doc, output.part, "wires");
    }
    const auto id = next();
    const auto wire = append(list, id, "wire", "Connection");
    valid &= yyjson_mut_obj_add_strn(doc, wire, "from", from.data(), from.size()) &&
             yyjson_mut_obj_add_strn(doc, wire, "to", to.empty() ? "" : to.data(), to.size()) &&
             yyjson_mut_obj_add_val(doc, wire, "link", output.link) &&
             yyjson_mut_obj_add_val(doc, wire, "depth", output.depth);
    for (const auto& [ref, key] : output.controls) {
      const auto path = label(ref);
      rename(ref, id, key ? text{} : path.substr(from.size()));
    }
  }
  return valid && serial <= limits::serial &&
         yyjson_mut_set_uint(field(patch, "serial"), serial);
}
} // namespace knf::document::detail
