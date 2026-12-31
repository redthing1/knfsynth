#include "document/reader.hpp"

#include <algorithm>

namespace knf::document::detail {
namespace {

bool includes(const auto& list, const auto& item) {
  return std::find(std::begin(list), std::end(list), item) != std::end(list);
}

// A saved strip can point into a parked model. Retain its field name
// even when the current model has no matching control.
bool control_name(text key) {
  const auto letter = [](char c) { return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z'); };
  return !key.empty() && letter(key.front()) && std::ranges::all_of(key.substr(1), [&](char c) {
    return letter(c) || (c >= '0' && c <= '9');
  });
}

bool parked(value item, auto accepts) {
  auto iter = yyjson_obj_iter_with(get(item, "variants"));
  while (auto key = yyjson_obj_iter_next(&iter)) {
    if (accepts(kind_of(yyjson_obj_iter_get_val(key)))) {
      return true;
    }
  }
  return false;
}

// a modulation outlet is a serial path. parked models must also be safe to
// play before subsequent sources and their filter driver taps are ready.
bool mod_effect(value item) {
  return is_mod_effect(kind_of(item)) && !get(item, "driver") && !get(item, "listen") &&
         !get(item, "lanes") && !get(item, "fx");
}
} // namespace

node_id side::pad_id(value item) {
  if (pads.empty()) {
    check(yyjson_is_str(item) && string(item).empty(), "Invalid part owner");
    return 0;
  }
  const auto name = id(string(item));
  check(pads.contains(name), "Invalid pad");
  return name;
}

void side::read_pads(value data, patch& sound) {
  std::map<text, node_id> groups;
  list(data, limits::pads, "Invalid pads", [&](value item) {
    auto& pad = sound.pads.emplace_back();
    pad.settings = module(item);
    pads.insert(pad.settings.id);
    pad.key = int(integer(get(item, "key"), 127, "Invalid trigger key"));
    check(accepts(*port(module_kind::pad, "note"), pad.key), "Invalid trigger key");

    const auto main = get(item, "main"), alt = get(item, "alt"), choke = get(item, "choke");
    if (!check(named(main) && named(alt) && named(choke), "Invalid strokes")) {
      return;
    }
    check(
        string(main) != string(alt) && string(main) != "Shared" && string(alt) != "Shared",
        "Invalid strokes"
    );
    if (!string(choke).empty()) {
      const auto group = groups.try_emplace(string(choke), node_id(groups.size() + 1));
      pad.choke = group.first->second;
    }
    if (const auto mode = get(item, "chokeMode")) {
      if (!check(pad.choke, "Choke mode needs a group")) {
        return;
      }
      const auto direction = string(mode);
      if (direction == "send") {
        pad.direction = choke_mode::send;
      } else if (direction == "receive") {
        pad.direction = choke_mode::receive;
      } else {
        check(direction == "both", "Invalid choke mode");
      }
    }
  });
}

void side::inserts(value data, patch& sound, unsigned limit, part* owner) {
  // count the whole tree against one chain budget, including the returns.
  const auto read = [&](const auto& self, value rows, insert_chain& output) -> void {
    list(rows, limit, "Invalid inserts", [&](value item) {
      if (!check(limit > 0, "Too many inserts")) {
        return;
      }
      --limit;
      auto& stage = output.emplace_back(member(item, owner));
      stage.driver = reference(get(item, "driver"), true);
      stage.mod_tap = outlet(get(item, "modTap"));
      stage.parked_output = !owner && parked(item, has_motion_output);
      if (auto source = get(item, "listen")) {
        sound.listeners.push_back({stage.module.id, reference(source, true)});
      }
      const auto paths = get(item, "lanes");
      const auto fx = get(item, "fx");
      if (is_mixer(stage.module.kind())) {
        if (check(!fx, "Expected mixer paths")) {
          self(self, paths, stage.children);
        }
      } else if (
          stage.module.kind() == module_kind::lane ||
          (has_feedback_path(stage.module.kind()) && fx)
      ) {
        if (check(!paths, "Invalid return")) {
          self(self, fx, stage.children);
        }
      } else {
        check(!paths && !fx, "Unexpected insert paths");
      }
    });
  };
  read(read, data, owner ? owner->inserts : sound.inserts);
}

void side::layers(value data, patch& sound) {
  check(!get(data, "preAmp"), "Amp position belongs to a part");
  read_pads(get(data, "pads"), sound);
  check((string(get(data, "device")) == "Drum") == !pads.empty(), "Invalid pads");
  if (media) {
    read_local(get(data, "local"), local);
  }

  std::set<node_id> used;
  list(get(data, "parts"), limits::parts, "Invalid parts", [&](value row) {
    auto& layer = sound.parts.emplace_back();
    layer.pad = pad_id(get(row, "pad"));
    layer.rule = reference(get(row, "rule"), true);
    layer.output = reference(get(row, "output"), true);
    if (layer.pad) {
      used.insert(layer.pad);
    }
    layer.settings = module(row, layer.pad);
    layer.amp = member(get(row, "amp"), &layer);
    for (auto scope : {stroke::shared, stroke::main, stroke::alternate}) {
      const auto& c = layer.settings.values(scope);
      check(c.vel_low() <= c.vel_high() && c.key_low() <= c.key_high(), "Invalid part range");
    }

    unsigned remaining = limits::chain;
    list(get(row, "sources"), limits::chain, "Invalid sources", [&](value src) {
      check(
          !get(src, "to") && !get(src, "link") && !get(src, "depth"),
          "Invalid oscillator output"
      );
      auto& source = layer.sources.emplace_back(member(src, &layer));
      if (auto part = get(src, "listen")) {
        check(is_live_source(source.module.kind()), "Invalid part input");
        sound.listeners.push_back({source.module.id, reference(part)});
      }
      source.output = reference(get(src, "output"), true);
      source.follows = reference(get(src, "follows"), true);
      source.trigger_from = reference(get(src, "triggerFrom"), true);
      if (const auto variants = get(src, "variants")) {
        fields(variants, "Invalid saved source", [&](text, value model) {
          source.variants.push_back(kind_of(model));
        });
      }
      source.band_output = outlet(get(src, "bandOutput"));
      if (const auto fx = get(src, "modFx")) {
        constexpr auto reason = "Invalid modulation inserts";
        list(fx, remaining, reason, [&](value item) {
          --remaining;
          check(mod_effect(item), reason);
          if (const auto parked = get(item, "variants")) {
            fields(parked, reason, [&](text, value model) {
              check(mod_effect(model), reason);
            });
          }
          source.mod_fx.emplace_back(member(item, &layer));
        });
      }
    });
    if (auto wires = get(row, "wires")) {
      list(wires, limits::routes, "Invalid audio connections", [&](value item) {
        const auto signal = get(item, "outlet");
        check(!signal || string(signal) == "audio", "Invalid connection outlet");
        layer.wires.push_back(
            {member(item, &layer),
             reference(get(item, "from")),
             reference(get(item, "to"), true),
             outlet(get(item, "modTap")),
             signal != nullptr}
        );
      });
    }
    inserts(get(row, "fx"), sound, remaining, &layer);
    if (const auto before = get(row, "preAmp")) {
      layer.pre_amp = integer(before, limits::chain, "Invalid amp position");
    }
    if (auto sends = get(row, "sends")) {
      list(sends, limits::bus, "Invalid group sends", [&](value item) {
        const auto from = reference(get(item, "from"), true);
        auto port = source_port::full;
        if (auto outlet = get(item, "outlet")) {
          const auto name = string(outlet);
          check(from && (name == "band" || name == "rest"), "Invalid send outlet");
          port = name == "band" ? source_port::band : source_port::rest;
        }
        layer.sends.push_back({member(item, &layer), reference(get(item, "to")), from, port});
      });
    }
  });
  check(used == pads, "Invalid pad without parts");

  inserts(get(data, "bus"), sound, limits::bus);
  sound.output = module(get(data, "main"));
}

void side::modulations(value data, patch& sound) {
  list(get(data, "mods"), limits::modulators, "Invalid modulators", [&](value item) {
    check(includes(catalog::colors, string(get(item, "color"))), "Invalid modulator");
    const auto& source = sound.modulators.emplace_back(module(item));
    if (auto part = get(item, "listen")) {
      sound.listeners.push_back({source.id, reference(part)});
    }
  });

  list(get(data, "links"), limits::routes, "Invalid assignments", [&](value item) {
    // a save targets a route's own controls. its destination may use a legacy path.
    if (!media) {
      module(item);
      return;
    }
    auto& link = sound.routes.emplace_back();
    link.to = reference(get(item, "to"));

    const auto to = slots.find(link.to);
    if (!check(to != slots.end(), "Invalid destination")) {
      return;
    }
    connection(item, link, to->second.kind);
    link.settings = module(item, to->second.pad);
  });
}

void side::graph(value data, patch& sound, assignments* out) {
  serial = integer(get(data, "serial"), limits::serial, "Invalid serial");
  if (!check(serial && named(get(data, "name")), "Invalid instrument name")) {
    return;
  }

  layers(data, sound);
  modulations(data, sound);
  automation(data, out);
}

void side::automation(value data, assignments* out) {
  const auto lanes = get(data, "automation");
  unsigned index = 0;
  constexpr auto reason = "Invalid automation slot";
  const auto bind = [&](value name, bool automatic = false) {
    const auto path = string(name);
    if (yyjson_is_str(name) && path.empty()) {
      ++index;
      return;
    }

    const auto dot = path.find('.');
    const auto target = id(path.substr(0, dot));
    const auto slot = slots.find(target);
    if (!check(slot != slots.end(), reason)) {
      return;
    }

    // macros keep their original bare id. every other control needs a port key.
    const auto& node = slot->second;
    const bool macro = node.kind == module_kind::macro;
    if (!check(macro == (dot == text::npos), reason)) {
      return;
    }
    const auto* field = port(node.kind, macro ? "value" : path.substr(dot + 1));
    if (!check(
            field && field->automatable && yyjson_is_num(get(node.data, field->key)), reason
        )) {
      return;
    }
    const auto position = unsigned(field - ports(node.kind).data());
    if (!assigned.emplace(target, position).second) {
      check(automatic, reason);
      return;
    }
    const auto lane = index++;
    if (out && !error) {
      auto label = node.name();
      if (node.kind == module_kind::feed) {
        const auto end = slots.find(reference(get(node.data, "to")));
        if (end != slots.end()) {
          label = end->second.name();
        }
      }
      if (node.kind == module_kind::wire) {
        const auto from = slots.find(reference(get(node.data, "from")));
        const auto to = slots.find(reference(get(node.data, "to"), true));
        if (from != slots.end()) {
          label = from->second.name();
          if (to != slots.end()) {
            label = join({label, " → ", to->second.name()});
          }
        }
      }
      auto owner = node.part ? slots.at(node.part).name() : std::string{};
      (*out)[lane] = {target, node.kind, field, std::move(label), std::move(owner)};
    }
  };
  if (lanes) {
    list(lanes, limits::macro_slots, reason, bind);
  }

  // Keep every saved address (including gaps), then expose the remaining
  // macros in instrument order, even before the editor is opened.
  auto mods = yyjson_arr_iter_with(get(data, "mods"));
  while (auto m = yyjson_arr_iter_next(&mods)) {
    if (error || index == limits::macro_slots) {
      break;
    }
    if (string(get(m, "kind")) == "macro" && !yyjson_is_false(get(m, "host"))) {
      bind(get(m, "id"), true);
    }
  }
}

void side::notes(value data, phrase& preview) {
  preview.steps = integer(get(data, "steps"), limits::pattern_steps, "Invalid pattern length");
  if (!check(preview.steps > 0, "Invalid pattern length")) {
    return;
  }

  // A cycle of grouped bars describes the grid. Playback only needs its total step count.
  if (const auto meter = get(data, "meter")) {
    constexpr auto reason = "Invalid pattern meter";
    unsigned cycle = 0;
    list(meter, preview.steps, reason, [&](value bar) {
      const auto unit = integer(get(bar, "unit"), limits::steps_per_whole, reason);
      if (!check(unit >= 2 && limits::steps_per_whole % unit == 0, reason)) {
        return;
      }
      unsigned beats = 0;
      list(get(bar, "groups"), preview.steps, reason, [&](value group) {
        const auto count = integer(group, preview.steps, reason);
        check(count > 0, reason);
        beats += count;
      });
      check(beats > 0, reason);
      cycle += beats * (limits::steps_per_whole / unit);
    });
    if (!check(cycle && preview.steps % cycle == 0, reason)) {
      return;
    }
  }

  std::set<std::pair<unsigned, node_id>> strikes;
  list(get(data, "events"), limits::events, "Invalid pattern", [&](value item) {
    auto& event = preview.notes.emplace_back();
    if (!check(kind_of(item) == module_kind::event, "Invalid strike")) {
      return;
    }
    event.settings = module(item);
    event.position = integer(get(item, "step"), preview.steps - 1, "Invalid step");
    // a live phrase can arrive on its own. the player checks pad and
    // modulation references against the graph that will play it.
    auto pad = get(item, "pad");
    check(yyjson_is_str(pad), "Invalid pad");
    event.pad = string(pad).empty() ? 0 : id(string(pad));

    const auto alt = get(item, "alt");
    if (!check(yyjson_is_bool(alt), "Invalid stroke")) {
      return;
    }
    event.alternate = yyjson_get_bool(alt);
    const auto key = event.pad ? event.pad : node_id(event.settings.base.key());
    check(strikes.emplace(event.position, key).second, "Invalid duplicate strike");

    fields(get(item, "holds"), "Invalid strike modulation", [&](text name, value v) {
      if (check(event.holds.size() < limits::modulators, "Too many held values")) {
        event.holds.push_back({id(name), number(v, "Invalid held value")});
      }
    });
  });
}

void side::views(value data) {
  if (!data) {
    return;
  }
  list(data, limits::views, "Invalid saved views", [&](value v) {
    pad_id(get(v, "pad"));
    auto paths = get(v, "fields");
    check(named(get(v, "name")) && yyjson_arr_size(paths) > 0, "Invalid saved strip");
    list(paths, limits::view_fields, "Invalid saved strip", [&](value item) {
      const auto path = string(item);
      const auto dot = path.find('.');
      if (!check(
              named(item) && dot != text::npos && control_name(path.substr(dot + 1)),
              "Invalid saved control"
          )) {
        return;
      }
      const auto target = path.substr(0, dot);
      if (target != "main") {
        id(target);
      }
    });
  });
}

std::unique_ptr<player::program> side::read(
    value data, bool playing, result* published, double rate
) {
  const auto device = string(get(data, "device"));
  const auto version = integer(get(data, "version"), 1, "Invalid instrument file");
  if (!check(
          version == 1 && (device == "Voice" || device == "Drum"), "Invalid instrument file"
      )) {
    return {};
  }

  patch sound;
  pattern preview;
  check(!get(data, "echo"), "Invalid delay routing");
  graph(data, sound, published ? &published->automation : nullptr);
  if (error) {
    return {};
  }

  auto seq = get(data, "seq");
  preview.clock = module(seq);
  notes(seq, preview.grid);
  views(get(data, "views"));
  // parked slots may reference later sources or modulators.
  if (!saved.empty()) {
    player::modulation_plan movements(sound.modulators);
    for (const auto& [id, slot] : slots) {
      if (has_motion_output(slot.kind) ||
          (!slot.part && parked(slot.data, has_motion_output))) {
        movements.outputs.push_back({id, 0});
      }
    }
    for (const auto& [identity, alternatives] : saved) {
      variants(identity, alternatives, sound, movements);
    }
  }
  if (!check(local.empty(), "Invalid stroke control")) {
    return {};
  }

  constexpr auto reason = "Invalid module or signal routing";
  if (!playing) {
    check(player::program::validate(std::move(sound), std::move(preview)), reason);
    return {};
  }
  if (published && !error) {
    for (const auto& pad : sound.pads) {
      published->pads.push_back({pad.key, slots.at(pad.settings.id).name()});
    }
  }
  auto ready = player::program::prepare(std::move(sound), std::move(preview), rate);
  check(bool(ready), reason);
  return ready;
}

const char* read_phrase(value data, phrase& out) {
  const recordings none;
  assets media{none, {}};
  side decoder(media);
  decoder.notes(data, out);
  return decoder.error;
}
} // namespace knf::document::detail
