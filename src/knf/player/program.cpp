#include "knf/player/program.hpp"

#include <algorithm>
#include <cmath>
#include <utility>

namespace knf::player {
namespace {
auto find_event(auto& grid, node_id id) noexcept {
  const auto it =
      std::ranges::find(grid.notes, id, [](const step& item) { return item.settings.id; });
  return it == grid.notes.end() ? nullptr : &*it;
}

// size each join for the longest converter path. a live switch can
// shorten any branch, including one that currently sets this maximum.
unsigned prepare_chain(std::span<insert> chain, unsigned count) {
  unsigned depth = 0;
  while (!chain.empty()) {
    auto [node, paths] = next_stage(chain);
    const auto kind = node.controls.spec().kind();
    node.prepare(count);
    if (has_feedback_path(kind)) {
      // The feedback path has its own clock. It never delays the dry path.
      prepare_chain(paths, count);
      continue;
    }
    if (!is_mixer(kind)) {
      // any filter can be exchanging places with a fourfold model.
      depth += is_filter(kind) || dsp::uses_converter(kind);
      continue;
    }

    const bool grouped = kind == module_kind::groups;
    unsigned longest = grouped ? depth : 0;
    unsigned second = 0;
    insert* leader = nullptr;
    for (auto lanes = paths; !lanes.empty();) {
      auto [lane, effects] = next_stage(lanes);
      lane.prepare(count);
      const unsigned steps = prepare_chain(effects, count);
      if (steps > longest) {
        leader = &lane;
        second = longest;
        longest = steps;
      } else {
        second = std::max(second, steps);
      }
    }
    node.alignment.prepare(longest, count);
    if (grouped && !node.additive) {
      node.direct.prepare(longest, count);
    }
    while (!paths.empty()) {
      auto& lane = next_stage(paths).node;
      // Even an empty branch can carry just one side of a moving split.
      lane.alignment.prepare(&lane == leader ? second : longest, count);
    }
    depth = grouped ? longest : depth + longest;
  }
  return depth;
}
} // namespace

program::program(patch&& data, pattern&& audition)
    : sound(std::move(data)), sequence(std::move(audition)), movements(sound.modulators),
      inputs(sound.inserts), output(sound.output) {}

bool program::validate(patch data, pattern audition) {
  program draft(std::move(data), std::move(audition));
  return draft.build();
}

std::unique_ptr<program> program::prepare(patch data, pattern audition, double rate) {
  auto result = std::unique_ptr<program>(new program(std::move(data), std::move(audition)));
  if (!result->build()) {
    return {};
  }

  for (auto& link : result->streams) {
    if (link.bank) {
      link.board = std::make_unique<dsp::soundboard>();
    } else {
      link.tape.prepare(rate);
    }
  }
  unsigned row_width = 0;
  for (auto& [id, node] : result->index) {
    auto& spec = *node.module;
    if (spec.kind() == module_kind::table) {
      spec.prepare_tables();
      for (auto scope : {stroke::shared, stroke::main, stroke::alternate}) {
        const auto& waves = drawing_as<wavetable>(spec.shape(scope));
        row_width = std::max(row_width, dsp::table_workspace::width_for(waves));
      }
    }
  }
  if (row_width) {
    result->scans = std::make_unique<dsp::table_workspace>(row_width);
  }

  // a saved comparison must validate both graphs. only the side we will hear
  // needs per-voice state and mix buffers.
  unsigned listeners = 0;
  for (auto& layer : result->paths) {
    const auto members =
        layer.data.pad ? std::max(layer.stack(stroke::main), layer.stack(stroke::alternate))
                       : layer.stack(stroke::shared);
    const unsigned count = limits::voices * members;
    layer.timing.resize(count);
    layer.amp.prepare_duration(count);
    for (auto& motion : layer.movements) {
      motion.history.resize(count);
    }
    for (auto& source : layer.sources) {
      const auto kind = source.controls.spec().kind();
      if (is_oscillator(kind)) {
        listeners = std::max(listeners, count);
      }
      for (auto& wire : source.outputs) {
        wire.motion.resize(count);
      }
      source.voices.prepare(kind, count, result->scans.get());
      prepare_chain(source.mod_fx, count);
    }
    const unsigned before = prepare_chain(layer.inserts_before_amp(), count);
    const unsigned after = prepare_chain(layer.inserts_after_amp(), count);
    for (auto& copy : layer.copies) {
      copy.levels.resize(count);
      copy.before_amp.prepare(before, count);
      copy.after_amp.prepare(after, count);
    }
  }
  // only one oscillator can be isolated at a time.
  result->auditions.resize(listeners);
  for (auto& layer : result->paths) {
    layer.auditions = result->auditions;
  }
  prepare_chain(result->bus, 2);
  return result;
}

bool program::add(module_spec& spec, target* destination, const path* owner) {
  if (owner && owner->data.pad) {
    spec.enable_strokes();
  }
  if (!spec.valid()) {
    return false;
  }
  for (auto id : ids::inputs) {
    if (id == spec.id) {
      return false;
    }
  }
  return index
      .emplace(spec.id, entry{.module = &spec, .destination = destination, .owner = owner})
      .second;
}

bool program::build() {
  if (sound.parts.empty() || sound.parts.size() > limits::parts ||
      sound.pads.size() > limits::pads || sound.modulators.size() > limits::modulators ||
      sound.routes.size() > limits::routes) {
    return false;
  }

  if (sound.output.kind() != module_kind::main || sound.output.id != ids::main ||
      !add(sound.output, &output)) {
    return false;
  }

  std::array<bool, 128> keys{};
  pad_controls.reserve(sound.pads.size());
  for (auto& pad : sound.pads) {
    auto& controls = pad_controls.emplace_back(pad.settings);
    if (pad.settings.kind() != module_kind::pad || !add(pad.settings, &controls) ||
        pad.key < 0 || pad.key > 127 || keys[pad.key]) {
      return false;
    }
    keys[pad.key] = true;
  }

  for (unsigned i = 0; i < sound.modulators.size(); ++i) {
    auto& mod = sound.modulators[i];
    const auto kind = mod.kind();
    auto* target = is_motion_target(kind) ? &movements.nodes[i] : nullptr;
    if (!is_modulator(kind) || !add(mod, target)) {
      return false;
    }
    if (kind == module_kind::repeat) {
      repeats.emplace_back(mod, sound);
    }
  }

  // a repeat can hold a value from a macro later in the list.
  for (const auto& rule : repeats) {
    if (!valid_repeat(rule.settings.drawing)) {
      return false;
    }
  }

  // reserve first. the edit index stores the address of each destination.
  paths.reserve(sound.parts.size());
  for (auto& part : sound.parts) {
    if (!build_path(part)) {
      return false;
    }
  }

  for (unsigned i = 0; i < sound.modulators.size(); ++i) {
    const auto from = sound.modulators[i].trigger_from;
    if (!from) {
      continue;
    }
    const auto it = index.find(from);
    if (it == index.end() || !it->second.generator) {
      return false;
    }
    const auto& entry = it->second;
    if (is_impact_source(entry.module->kind())) {
      entry.generator->ports.emits = true;
      entry.generator->hit_clocks.push_back(i);
    } else if (!std::ranges::any_of(entry.owner->data.sources, [from](const auto& s) {
                 return s.module.id == from && s.can_be(is_impact_source);
               })) {
      return false;
    }
  }

  if (!build_chain(sound.inserts) || !build_listeners()) {
    return false;
  }

  auto& clock = sequence.clock;
  return build_routes() && clock.kind() == module_kind::transport && clock.id == ids::loop &&
         add(clock) && valid_phrase(sequence.grid);
}

bool program::build_routes() {
  for (auto& link : sound.routes) {
    if (link.settings.kind() != module_kind::route || !add(link.settings)) {
      return false;
    }

    const auto found = index.find(link.to);
    if (found == index.end()) {
      return false;
    }
    auto* target = found->second.destination;
    if (!target || !target->connect(link, movements)) {
      return false;
    }

    if (target->spec().has_strokes()) {
      link.settings.enable_strokes();
    }
    const auto& port = ports(target->spec().kind())[link.port];
    index.at(link.settings.id).depth_limit = port.span;
  }
  if (!movements.schedule()) {
    return false;
  }
  for (auto& path : paths) {
    path.movements.reserve(movements.memories.size());
    for (auto id : movements.memories) {
      path.movements.push_back({id, {}});
    }
  }
  return true;
}

bool program::valid_phrase(const phrase& grid) const noexcept {
  if (!grid.steps || grid.steps > limits::pattern_steps || grid.notes.size() > limits::events) {
    return false;
  }

  // event identities live only as long as their phrase. keeping pointers to
  // them in the graph index would force a rebuild on every step edit.
  std::array<node_id, limits::events> keys;
  auto end = keys.begin();
  for (const auto& event : grid.notes) {
    const auto& spec = event.settings;
    if (spec.kind() != module_kind::event || !spec.valid() || spec.id > limits::serial ||
        index.contains(spec.id) || event.position >= grid.steps ||
        (sound.pads.empty() ? event.pad != 0 || spec.base.pitch() != 0
                            : !find_pad(event.pad)) ||
        !valid_holds(event.holds)) {
      return false;
    }
    *end++ = spec.id;
  }
  std::sort(keys.begin(), end);
  return std::adjacent_find(keys.begin(), end) == end;
}

bool program::valid_repeat(const drawing_data& data) const noexcept {
  const auto* steps = std::get_if<drawing_ptr<repeat_grid>>(&data);
  return steps && steps->get() &&
         std::ranges::all_of(*steps->get(), [&](const repeat_step& hit) {
           return valid_holds(hit.holds);
         });
}

bool program::valid_holds(std::span<const held_value> values) const noexcept {
  if (values.size() > sound.modulators.size()) {
    return false;
  }
  for (unsigned i = 0; i < values.size(); ++i) {
    const auto& hold = values[i];
    const auto it = index.find(hold.target);
    const auto* mod = it == index.end() ? nullptr : it->second.module;
    if (!mod || (mod->kind() != module_kind::lfo && mod->kind() != module_kind::macro)) {
      return false;
    }
    const double lower = mod->kind() == module_kind::lfo ? -1 : 0;
    if (!(hold.value >= lower && hold.value <= 1)) {
      return false;
    }
    for (unsigned j = 0; j < i; ++j) {
      if (values[j].target == hold.target) {
        return false;
      }
    }
  }
  return true;
}

const module_spec* program::find(node_id id) const noexcept {
  const auto it = index.find(id);
  if (it != index.end()) {
    return it->second.module;
  }
  const auto* event = find_step(id);
  return event ? &event->settings : nullptr;
}

const pad* program::find_pad(node_id id) const noexcept {
  for (const auto& pad : sound.pads) {
    if (pad.settings.id == id) {
      return &pad;
    }
  }
  return nullptr;
}

const step* program::find_step(node_id id) const noexcept {
  return find_event(sequence.grid, id);
}

bool program::exchange_holds(node_id id, std::vector<held_value>& values) noexcept {
  auto* event = find_event(sequence.grid, id);
  if (!event || !valid_holds(values)) {
    return false;
  }

  // a held note owns its capture. these values affect future strikes only.
  event->holds.swap(values);
  return true;
}

edit_result program::set(const edit& change) noexcept {
  const auto found = index.find(change.id);
  entry item{};
  if (found != index.end()) {
    item = found->second;
  } else if (auto* event = find_event(sequence.grid, change.id)) {
    item.module = &event->settings;
  } else {
    return edit_result::rejected;
  }

  auto& spec = *item.module;
  const auto parameters = ports(spec.kind());
  if (change.port >= parameters.size()) {
    return edit_result::rejected;
  }

  const auto field = parameters[change.port].field;
  if (spec.kind() == module_kind::event && field == param::pitch && sound.pads.empty() &&
      change.value.value_or(0) != 0) {
    return edit_result::rejected;
  }
  if (field == param::link && change.value && item.owner &&
      !oscillator_input::accepts_samples(*change.value)) {
    for (const auto& wire : item.owner->data.wires) {
      if (wire.settings.id == change.id && wire.audio_only) {
        return edit_result::rejected;
      }
    }
  }
  // member count sizes the prepared banks. change it via graph exchange.
  if (field == param::stack) {
    return edit_result::rejected;
  }
  if (field == param::amount && change.value && std::abs(*change.value) > item.depth_limit) {
    return edit_result::rejected;
  }

  const double before = spec.base[field];
  if (!spec.set(change.port, change.scope, change.value)) {
    return edit_result::rejected;
  }

  if (field == param::on && spec.kind() == module_kind::part) {
    const auto& layer = *item.owner;
    const auto pad = layer.data.pad;
    if (pad && layer.rule && layer.rule->refresh(pad, sound.parts)) {
      return edit_result::strokes_changed;
    }
  }
  if (before == spec.base[field]) {
    return edit_result::applied;
  }

  if (spec.kind() == module_kind::main && field == param::mode) {
    return edit_result::mode_changed;
  }
  if (spec.kind() == module_kind::repeat) {
    if (field == param::length) {
      return edit_result::length_changed;
    }
    if ((field == param::channel || (field == param::playback && spec.base.channel())) &&
        spec.base.on()) {
      return edit_result::input_changed;
    }
    if (field == param::on || (field == param::clock && spec.base.on())) {
      return edit_result::rule_changed;
    }
  }
  if (spec.kind() == module_kind::transport ||
      (spec.kind() == module_kind::event && field == param::offset)) {
    return edit_result::timing_changed;
  }
  if (spec.kind() == module_kind::event) {
    return edit_result::event_changed;
  }
  return edit_result::applied;
}

bool program::replace_drawing(node_id id, stroke scope, drawing_data& data) noexcept {
  // live replacements arrive fully rendered. never start a transform here.
  if (std::holds_alternative<table_recipe>(data)) {
    return false;
  }
  const auto found = index.find(id);
  if (found == index.end()) {
    return false;
  }
  auto& node = found->second;
  if (node.module->kind() == module_kind::repeat && !valid_repeat(data)) {
    return false;
  }
  if (!node.module->exchange_drawing(scope, data)) {
    return false;
  }
  if (node.generator) {
    // a subsequent edit may reuse the old drawing's address.
    if (scans) {
      scans->clear();
    }
    node.generator->voices.replace_drawing(*node.module, scope, data);
  }
  return true;
}

} // namespace knf::player
