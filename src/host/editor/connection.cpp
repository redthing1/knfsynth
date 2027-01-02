#include "host/editor/connection.hpp"
#include "document/reader.hpp"

namespace knf::host::editor {
namespace {
using namespace document::detail;

unsigned number(value data, const char* field) noexcept {
  auto n = get(data, field);
  return yyjson_is_uint(n) && yyjson_get_uint(n) <= UINT32_MAX ? unsigned(yyjson_get_uint(n))
                                                               : 0;
}

solo read_solo(value data, const char* field) noexcept {
  auto list = get(data, field);
  if (!yyjson_is_arr(list)) {
    return solo{{{number(data, field)}}};
  }
  solo command{};
  auto& ids = command.selection.ids;
  if (yyjson_arr_size(list) > ids.size()) {
    return {};
  }
  for (size_t i = 0; i < yyjson_arr_size(list); ++i) {
    auto item = yyjson_arr_get(list, i);
    if (!yyjson_is_uint(item) || !yyjson_get_uint(item) || yyjson_get_uint(item) > UINT32_MAX) {
      return {};
    }
    ids[i] = node_id(yyjson_get_uint(item));
  }
  return command;
}

bool flag(value data, const char* field) noexcept {
  return yyjson_get_bool(get(data, field));
}

std::optional<revision_options> read_revision(value data, const sound& previous) {
  revision_options options{.reuse = flag(data, "reuse")};
  auto pairs = get(data, "phases");
  if (yyjson_arr_size(pairs) % 2 ||
      yyjson_arr_size(pairs) > 2 * limits::parts * limits::chain) {
    return {};
  }
  for (size_t i = 0; i < yyjson_arr_size(pairs); i += 2) {
    options.phases.push_back(
        {unsigned(yyjson_get_uint(yyjson_arr_get(pairs, i))),
         unsigned(yyjson_get_uint(yyjson_arr_get(pairs, i + 1)))}
    );
  }

  const auto follow = get(data, "follow");
  if (follow &&
      (!yyjson_is_arr(follow) ||
       yyjson_arr_size(follow) > ports(module_kind::main).size() + limits::macro_slots)) {
    return {};
  }
  const auto& controls = previous.parameters;
  for (size_t i = 0; i < yyjson_arr_size(follow); ++i) {
    const auto item = yyjson_arr_get(follow, i);
    const auto node = yyjson_get_uint(yyjson_arr_get(item, 0));
    const auto key = string(yyjson_arr_get(item, 1));
    if (yyjson_arr_size(item) != 2 || !node || key.empty()) {
      return {};
    }
    for (size_t j = 0; j < controls.size(); ++j) {
      const auto& parameter = controls[j];
      if (parameter.node == node && parameter.field->key == key) {
        options.follow.set(j);
      }
    }
  }
  return options;
}

std::optional<player::edit> read_edit(value item) {
  const auto id = number(item, "target");
  const auto scope = number(item, "local");
  auto data = get(item, "value");
  if (!id || scope > 2 || !yyjson_is_uint(get(item, "index")) ||
      yyjson_get_uint(get(item, "index")) >= limits::ports ||
      (!yyjson_is_num(data) && !yyjson_is_null(data))) {
    return {};
  }
  player::edit edit{id, number(item, "index"), stroke(scope), std::nullopt};
  if (yyjson_is_num(data)) {
    edit.value = yyjson_get_num(data);
  }
  return edit;
}

std::optional<action> change(value item, session& project, document::cycle_rows rows) {
  if (get(item, "index")) {
    if (auto edit = read_edit(item)) {
      return control{*edit};
    }
    return {};
  }
  const auto id = number(item, "target");
  const auto scope = number(item, "local");
  if (!id || scope > 2) {
    return {};
  }
  if (auto values = get(item, "holds")) {
    const auto count = yyjson_arr_size(values);
    if (!yyjson_is_arr(values) || count % 2 || count > 2 * limits::modulators) {
      return {};
    }
    holds update{id, {}};
    update.values.reserve(count / 2);
    for (size_t i = 0; i < count; i += 2) {
      const auto key = yyjson_get_uint(yyjson_arr_get(values, i));
      const auto level = yyjson_arr_get(values, i + 1);
      if (!key || key >= ids::velocity || !yyjson_is_num(level) ||
          std::abs(yyjson_get_num(level)) > 1) {
        return {};
      }
      update.values.push_back({node_id(key), yyjson_get_num(level)});
    }
    return update;
  }

  if (auto data = get(item, "drawing")) {
    const auto kind = kind_of(item);
    if (unsigned(kind) >= std::size(catalog::drawing_keys) ||
        catalog::drawing_keys[unsigned(kind)].empty() ||
        catalog::drawing_keys[unsigned(kind)] == "asset") {
      return {};
    }
    drawing_data payload;
    if (!scope || !yyjson_is_null(data)) {
      reader decoder;
      const document::recordings empty;
      assets media{empty, {}};
      const auto* old =
          kind == module_kind::table ? project.last_table(id, stroke(scope)) : nullptr;
      payload = kind == module_kind::table
                    ? make_drawing(cycles(decoder, data, old, rows).complete())
                    : drawing(decoder, kind, data, media);
      if (decoder.error || !valid_drawing(kind, payload)) {
        return {};
      }
    }
    return drawing_edit{id, stroke(scope), std::move(payload)};
  }

  return {};
}

bool read_settings(
    value list, session& project, document::cycle_rows rows, audition_edits::sequence& edits
) {
  if (!yyjson_is_arr(list)) {
    return false;
  }
  edits.reserve(yyjson_arr_size(list));
  auto iter = yyjson_arr_iter_with(list);
  while (auto* item = yyjson_arr_iter_next(&iter)) {
    auto update = change(item, project, rows);
    if (!update) {
      return false;
    }
    if (auto* knob = std::get_if<control>(&*update)) {
      if (!knob->edit.value && knob->edit.scope == stroke::shared) {
        return false;
      }
      edits.emplace_back(knob->edit);
    } else if (auto* curve = std::get_if<drawing_edit>(&*update)) {
      edits.emplace_back(std::move(*curve));
    } else {
      return false;
    }
  }
  return true;
}
} // namespace

bool connection::send(action message) {
  return input.send(project, std::move(message));
}

result connection::receive(std::string_view packet) {
  if (packet == "ready") {
    // a new web process can arrive while the same plug-in window is alive.
    detach();
    opened = 0;
    attached = true;
    meters.watch(visible);
    return result::ready;
  }
  if (!attached) {
    return result::ignored;
  }
  if (packet == "detached") {
    detach();
    return result::sent;
  }
  if (packet == "poll") {
    return result::poll;
  }

  const auto preset = project.current().identity().preset;
  if (packet.starts_with("opened ")) {
    if (packet.substr(7) == std::to_string(preset)) {
      opened = preset;
    }
    return result::ignored;
  }
  if (opened != preset) {
    return result::ignored;
  }
  if (packet == "finish") {
    return send(signal::finish) ? result::sent : result::invalid;
  }

  using namespace document::detail;
  json incoming(packet);
  auto data = incoming.root();
  const auto type = string(get(data, "type"));
  if (type == "capture") {
    const auto id = number(data, "id");
    const auto rate = number(data, "rate");
    if (!id) {
      take.cancel();
    } else if (!rate) {
      take.stop();
    } else if (rate >= limits::min_rate && rate <= limits::max_rate && visible) {
      take.start(id, rate, flag(data, "recent"), number(data, "held"));
    } else {
      return result::invalid;
    }
    return result::sent;
  }
  auto waves = wave_sources::receive(data, saved, draft);
  if (!waves) {
    return result::invalid;
  }
  // wait for the editor's first refresh after showing it again. events from
  // the previous visit can still be queued in the browser process.
  const bool preview_enabled = visible && !clear_preview;
  if (type == "audition") {
    if (!preview_enabled) {
      return result::ignored;
    }
    if (auto changes = get(data, "changes")) {
      audition_edits edits;
      const auto restore = get(data, "restore");
      if (!read_settings(changes, project, waves->cycles(), edits.values) ||
          (restore &&
           !read_settings(restore, project, waves->cycles(), edits.restore.emplace()))) {
        return result::invalid;
      }
      return send(std::move(edits)) ? result::sent : result::invalid;
    }
    auto file = get(data, "file");
    if (!file) {
      return send(signal::end_audition) ? result::sent : result::invalid;
    }

    const auto scope = flag(data, "whole") ? audition_scope::sound : audition_scope::parts;
    auto graph = project.prepare_audition(encode(file), flag(data, "reuse"), scope, *waves);
    if (!graph) {
      return result::invalid;
    }
    return send(audition{scope, std::move(graph)}) ? result::sent : result::invalid;
  }
  if (type == "program") {
    auto options = read_revision(data, project.current());
    if (!options) {
      return result::invalid;
    }

    auto bytes = encode(get(data, "file"));
    const bool ok = flag(data, "restart")
                        ? project.load(std::move(bytes), *waves)
                        : project.revise(std::move(bytes), std::move(*options), *waves);
    if (!ok) {
      return result::invalid;
    }
    saved = std::move(*waves);
    draft = {};
    opened = project.current().identity().preset;
    revision = number(data, "revision");
    if (preview_enabled) {
      send(read_solo(data, "solo"));
    }
    return result::loaded;
  }
  if (type == "view") {
    const auto state = get(data, "state");
    if (!yyjson_is_obj(state)) {
      return result::invalid;
    }
    project.remember_view(encode(state));
    return result::ignored;
  }
  if (type == "remember") {
    if (!project.remember(encode(get(data, "file")), *waves)) {
      return result::invalid;
    }
    saved = std::move(*waves);
    draft = {};
    return result::changed;
  }
  if (type == "phrase") {
    auto grid = std::make_unique<phrase>();
    if (read_phrase(get(data, "data"), *grid)) {
      return result::invalid;
    }
    return send(std::move(grid)) ? result::sent : result::invalid;
  }
  if (type == "panel") {
    auto changes = get(data, "changes");
    if (!yyjson_is_arr(changes)) {
      return result::invalid;
    }
    auto iter = yyjson_arr_iter_with(changes);
    while (auto* item = yyjson_arr_iter_next(&iter)) {
      auto update = change(item, project, waves->cycles());
      if (!update || !send(std::move(*update))) {
        return result::invalid;
      }
    }
    if (!waves->cycles().empty()) {
      draft = std::move(*waves);
    }
    if (!preview_enabled) {
      send(signal::finish);
    }
    return result::sent;
  }

  if (type == "focus") {
    meters.select(number(data, "pad"), {number(data, "first"), number(data, "last")});
    return result::ignored;
  }
  if (!preview_enabled) {
    return result::ignored;
  }
  action message{};
  if (type == "on") {
    auto handle = number(data, "handle");
    if (!handle) {
      return result::invalid;
    }
    const player::note key{
        handle,
        int(number(data, "key")),
        int(number(data, "v")),
        number(data, "pad"),
        flag(data, "alt"),
        number(data, "preview")
    };
    message = press{key, flag(data, "whenIdle"), number(data, "repeatStep")};
  } else if (type == "off") {
    message = release{number(data, "handle"), flag(data, "cut")};
  } else if (type == "loop") {
    message = preview{flag(data, "play")};
  } else if (type == "solo") {
    message = read_solo(data, "id");
  } else if (type == "comparePower") {
    message = compare_power{number(data, "id"), stroke(number(data, "local"))};
  } else if (type == "freeze") {
    message = freeze{number(data, "id"), flag(data, "down")};
  } else if (type == "listen") {
    listen probe{number(data, "id"), number(data, "outlet")};
    probe.frequency = yyjson_get_num(get(data, "frequency"));
    probe.strike = {number(data, "hand"), number(data, "mask")};
    if (const auto wave = get(data, "cycle")) {
      reader decoder;
      auto prep = cycles(decoder, wave, nullptr);
      if (decoder.error) {
        return result::invalid;
      }
      probe.cycle = make_drawing(std::move(prep).complete());
      if (!valid_drawing(module_kind::table, probe.cycle) ||
          drawing_as<wavetable>(probe.cycle).size() != 1) {
        return result::invalid;
      }
    }
    message = std::move(probe);
  } else if (type == "bend") {
    message = expression{expression::bend, yyjson_get_num(get(data, "value"))};
  } else if (type == "keyPressure" || type == "keyTuning") {
    const auto kind = type == "keyPressure" ? key_expression::pressure : key_expression::tuning;
    key_expression finger{kind, number(data, "handle"), std::nullopt};
    const auto level = get(data, "value");
    if (!finger.handle || !(yyjson_is_num(level) || yyjson_is_null(level))) {
      return result::invalid;
    }
    if (yyjson_is_num(level)) {
      finger.value = yyjson_get_num(level);
    }
    message = finger;
  } else if (type == "pressure") {
    message = expression{expression::pressure, yyjson_get_num(get(data, "value"))};
  } else if (type == "wheel") {
    message = expression{expression::wheel, yyjson_get_num(get(data, "value"))};
  } else if (type == "panic") {
    message = signal::panic;
  } else if (type == "release") {
    message = signal::release_keys;
  } else {
    return result::invalid;
  }
  return send(std::move(message)) ? result::sent : result::invalid;
}

void connection::show(bool on) noexcept {
  if (visible == on) {
    return;
  }
  visible = on;
  if (!attached) {
    return;
  }
  meters.watch(on);
  if (!on) {
    take.watch(0);
    take.cancel();
    send(signal::close);
    clear_preview = true;
  }
}

void connection::detach() noexcept {
  if (attached) {
    take.watch(0);
    take.cancel();
    meters.watch(false);
    meters.select(0);
    send(signal::close);
    attached = false;
    draft = {};
    saved = {};
    clear_preview = false;
  }
}

void connection::close() noexcept {
  detach();
  visible = true;
}
} // namespace knf::host::editor
