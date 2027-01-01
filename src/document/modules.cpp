#include "document/reader.hpp"

#include <algorithm>
#include <charconv>

double knf::document::inherited_release(double decay) noexcept {
  return std::min(-8., decay);
}

namespace knf::document::detail {
module_kind kind_of(value item) {
  const auto name = string(get(item, "kind"));
  const auto keys = std::span{catalog::kind_names};
  const auto found = std::find(keys.begin(), keys.end(), name);
  return module_kind(found - keys.begin());
}

namespace {
const char* reason(module_kind k) {
  switch (k) {
  case module_kind::field:
    return "Invalid noise field";
  case module_kind::contact:
    return "Invalid contact";
  case module_kind::contour:
    return "Invalid contour";
  default:
    return "Invalid module settings";
  }
}

node_id identity(reader& r, text name, node_id serial) {
  constexpr auto message = "Invalid identity";
  if (!r.check(name.size() >= 2 && name[0] == 'n' && name[1] != '0', message)) {
    return 0;
  }

  node_id n{};
  const auto* last = name.data() + name.size();
  auto [end, ec] = std::from_chars(name.data() + 1, last, n);
  return r.check(end == last && ec == std::errc{} && n <= serial, message) ? n : 0;
}
} // namespace

node_id side::id(text name) {
  return identity(*this, name, serial);
}

std::vector<held_value> read_holds(reader& r, value data, node_id serial) {
  std::vector<held_value> holds;
  r.fields(data, "Invalid strike modulation", [&](text name, value v) {
    if (r.check(holds.size() < limits::modulators, "Too many held values")) {
      holds.push_back({identity(r, name, serial), r.number(v, "Invalid held value")});
    }
  });
  return holds;
}

node_id side::reference(value v, bool optional) {
  const auto name = string(v);
  if (optional && name.empty() && (!v || yyjson_is_str(v))) {
    return 0;
  }
  for (const auto& fixed : catalog::nodes) {
    if (name == fixed.name) {
      return fixed.id;
    }
  }
  return id(name);
}

// absence follows the default. an explicit empty string selects port zero.
std::optional<node_id> side::outlet(value field) {
  if (field) {
    return reference(field, true);
  }
  return std::nullopt;
}

void side::read_local(value data, overrides& edits) {
  fields(data, "Invalid articulation", [&](text owner, value fields_data) {
    if (!check(
            owner.size() >= 3 && (owner.back() == 'A' || owner.back() == 'B'),
            "Invalid articulation"
        )) {
      return;
    }
    const auto pad = id(owner.substr(0, owner.size() - 1));
    const auto scope = owner.back() == 'A' ? stroke::main : stroke::alternate;
    if (!check(pads.contains(pad), "Invalid stroke owner")) {
      return;
    }

    fields(fields_data, "Invalid stroke", [&](text path, value item) {
      const auto dot = path.find('.');
      if (!check(dot != text::npos, "Invalid stroke control")) {
        return;
      }
      const auto target = id(path.substr(0, dot));
      edits[target].push_back({pad, scope, path.substr(dot + 1), item});
    });
  });
}

drawing_data side::material(const module_spec& spec, stroke scope, value data) {
  if (spec.kind() != module_kind::table || get(data, "ref")) {
    return drawing(*this, spec.kind(), data, *media);
  }

  const drawing_data* previous{};
  if (media->previous) {
    const auto found = media->previous->find({spec.id, scope});
    if (found != media->previous->end()) {
      previous = &found->second;
    }
  }
  return std::make_shared<const wavetable::preparation>(
      cycles(*this, data, previous, media->cycles)
  );
}

void side::apply(module_spec& spec, node_id pad, overrides& edits, bool inherit_release) {
  const auto it = edits.find(spec.id);
  if (it == edits.end()) {
    return;
  }

  const auto drawing_key = catalog::drawing_keys[unsigned(spec.kind())];
  spec.enable_strokes();
  for (const auto& change : it->second) {
    if (!check(pad && pad == change.pad, "Invalid stroke owner")) {
      return;
    }
    if (!drawing_key.empty() && drawing_key == change.key) {
      auto shape = material(spec, change.scope, change.data);
      check(spec.set_drawing(change.scope, std::move(shape)), reason(spec.kind()));
    } else {
      const auto* field = port(spec.kind(), change.key);
      if (!check(field, "Invalid stroke control")) {
        return;
      }
      const auto i = unsigned(field - ports(spec.kind()).data());
      const double v = number(change.data, "Invalid stroke value");
      check(spec.set(i, change.scope, v), "Invalid stroke value");
    }
  }
  if (inherit_release) {
    const auto index = unsigned(port(spec.kind(), "releaseBend") - ports(spec.kind()).data());
    for (const auto& change : it->second) {
      if (change.key != "curve") {
        continue;
      }
      const auto here = [&](const setting& entry) {
        return change.scope == entry.scope && entry.key == "releaseBend";
      };
      if (std::none_of(it->second.begin(), it->second.end(), here)) {
        spec.set(index, change.scope, inherited_release(spec.values(change.scope).curve()));
      }
    }
  }
  edits.erase(it);
}

void side::settings(value data, module_spec& spec, node_id pad, overrides& edits) {
  if (!check(named(get(data, "name")), "Invalid module name")) {
    return;
  }
  check(
      spec.kind() == module_kind::part || !get(data, "preAmp"), "Amp position belongs to a part"
  );
  spec.trigger_from = reference(get(data, "triggerFrom"), true);
  check(is_source(spec.kind()) || !get(data, "modFx"), "Modulation inserts need a source");
  if (get(data, "modTap")) {
    check(
        spec.kind() == module_kind::wire ||
            (is_filter(spec.kind()) && !string(get(data, "driver")).empty()),
        "Invalid modulation tap"
    );
  }
  // Editor patches normally follow the catalog. Continue from the last
  // control and let the iterator wrap for keys stored in a different order.
  auto controls = yyjson_obj_iter_with(data);
  for (const auto& info : ports(spec.kind())) {
    const auto item = yyjson_obj_iter_getn(&controls, info.key.data(), info.key.size());
    if (!item && info.optional) {
      continue;
    }
    spec.base[info.field] = number(item, "Invalid control value");
  }

  const auto key = catalog::drawing_keys[unsigned(spec.kind())];
  if (!key.empty()) {
    spec.drawing = material(spec, stroke::shared, get(data, key));
  }

  const bool inherited = (spec.kind() == module_kind::amp || spec.kind() == module_kind::env) &&
                         !get(data, "releaseBend");
  if (inherited) {
    spec.base[param::release_bend] = inherited_release(spec.base.curve());
  }

  apply(spec, pad, edits, inherited);
  check(spec.valid(), reason(spec.kind()));
}

module_spec side::member(value data, const part* owner) {
  return owner ? module(data, owner->pad, owner->settings.id) : module(data);
}

module_spec side::module(value data, node_id pad, node_id owner) {
  const auto kind = kind_of(data);
  const auto identity = reference(get(data, "id"));
  module_spec spec(kind, identity);
  if (!check(kind != module_kind::count, "Unknown module")) {
    return spec;
  }

  if (!check(identities.insert(identity).second, "Invalid duplicate identity")) {
    return spec;
  }
  slots.emplace(identity, slot{kind, pad, data, owner});
  // a save needs the live nodes, without preparing samples or drawings again.
  if (!media) {
    return spec;
  }
  settings(data, spec, pad, local);
  if (auto alternatives = get(data, "variants")) {
    saved.emplace_back(identity, alternatives);
  }
  return spec;
}

void side::connection(value item, route& link, module_kind kind) {
  const auto* field = port(kind, string(get(item, "key")));
  if (!check(field && field->span, "Invalid assignment")) {
    return;
  }
  link.from = reference(get(item, "from"));
  link.via = reference(get(item, "via"), true);
  link.port = unsigned(field - ports(kind).data());
}

void side::variants(
    node_id identity,
    value alternatives,
    const patch& sound,
    const player::modulation_plan& mods
) {
  const auto live = slots.at(identity);
  const auto pad = live.pad;
  const auto owner =
      std::ranges::find(sound.parts, live.part, [](const part& p) { return p.settings.id; });
  const auto source_in_part = [&](node_id other) -> const generator* {
    if (owner == sound.parts.end()) {
      return nullptr;
    }
    const auto source = std::ranges::find(owner->sources, other, [](const generator& s) {
      return s.module.id;
    });
    return source == owner->sources.end() ? nullptr : &*source;
  };

  constexpr auto reason = "Invalid saved engine";
  fields(alternatives, reason, [&](text key, value data) {
    const auto kind = kind_of(data);
    const bool same_group =
        (is_source(live.kind) && is_source(kind)) || (is_effect(live.kind) && is_effect(kind));
    if (!check(
            same_group && kind != live.kind && key == catalog::kind_names[unsigned(kind)],
            reason
        )) {
      return;
    }
    if (!check(
            reference(get(data, "id")) == identity && !get(data, "variants") &&
                !get(data, "modFx"),
            reason
        )) {
      return;
    }

    // A worklet packet carries only the id and type of each parked
    // model. Opening or saving a document always checks the whole model.
    if (media->parked_outlets_only) {
      return;
    }

    overrides changes;
    read_local(get(data, "locals"), changes);
    module_spec model(kind, identity);
    settings(data, model, pad, changes);

    auto sibling = [&](node_id other) {
      return is_oscillator(kind) && other != identity && source_in_part(other);
    };
    if (const auto source = outlet(get(data, "listen"))) {
      const auto it = slots.find(*source);
      const bool valid = !*source || (it != slots.end() && is_mix_input(it->second.kind));
      const bool receive = is_live_source(kind) && owner != sound.parts.end() && *source &&
                           !owner->in_mix(*source);
      check(valid && ((has_detector(kind) && !live.part) || receive), "Invalid saved input");
    }
    if (const auto driver = reference(get(data, "driver"), true)) {
      const auto* source = source_in_part(driver);
      check(
          is_filter(kind) && source && source->mod_stop(outlet(get(data, "modTap"))),
          "Invalid saved filter input"
      );
    }
    if (const auto from = reference(get(data, "triggerFrom"), true)) {
      const auto* source = source_in_part(from);
      check(
          from != identity && source && source->can_be(is_impact_source),
          "Invalid saved trigger input"
      );
    }
    const auto outgoing = get(data, "outgoing");
    check(
        !get(data, "to") && !get(data, "link") &&
            (!outgoing || (yyjson_is_arr(outgoing) && !yyjson_arr_size(outgoing))),
        "Invalid saved audio path"
    );
    const auto follows = reference(get(data, "follows"), true);
    check(!follows || sibling(follows), "Invalid saved pitch reference");
    if (const auto followers = get(data, "followers")) {
      std::set<node_id> tracking;
      list(followers, limits::chain, reason, [&](value dest) {
        const auto input = id(string(dest));
        check(sibling(input) && tracking.insert(input).second, "Invalid saved pitch reference");
      });
    }

    list(get(data, "parked"), limits::routes, "Invalid saved assignment", [&](value item) {
      const auto serial = id(string(get(item, "id")));
      if (!check(
              kind_of(item) == module_kind::route && identities.insert(serial).second &&
                  !get(item, "variants"),
              reason
          )) {
        return;
      }
      route link;
      link.settings.id = serial;
      link.to = reference(get(item, "to"));
      connection(item, link, kind);
      settings(item, link.settings, pad, changes);
      // the same connection rules apply before and after restoring an engine.
      check(player::target(model).connect(link, mods), "Invalid saved assignment");
    });
    check(changes.empty(), "Invalid saved control");
  });
}

} // namespace knf::document::detail
