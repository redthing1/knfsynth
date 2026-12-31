#include "knf/player/program.hpp"
#include "knf/player/voices.hpp"
#include "knf/player/wiring.hpp"

#include <algorithm>
#include <set>
#include <tuple>

namespace knf::player {

input_layout::input_layout(const insert_chain& chain) {
  for (const auto& stage : chain) {
    if (stage.module.kind() != module_kind::groups) {
      continue;
    }
    for (const auto& lane : stage.children) {
      lanes.push_back(lane.module.id);
    }
    if (&stage == &chain.front()) {
      initial = unsigned(lanes.size());
    }
  }
}

unsigned input_layout::slot(node_id id) const noexcept {
  if (!id) {
    return 0;
  }
  const auto it = std::ranges::find(lanes, id);
  return it == lanes.end() ? 0 : 1 + unsigned(it - lanes.begin());
}

bool program::build_chain(
    insert_chain& stages, path* owner, std::span<const wired_source> wiring
) {
  // lay out a subtree in playing order. its extent lets the player skip it
  // or pass it to a branch without following names, allocating or sorting.
  struct location {
    insert_stage* stage;
    unsigned extent;
  };

  std::array<location, std::max(limits::chain, limits::bus)> order;
  const auto limit = owner ? limits::chain : limits::bus;
  unsigned count = 0;

  // source inserts share the part's processor budget and lifetimes. only the
  // steps from the mixer onward belong to the audible signal and its tails.
  for (const auto& input : wiring) {
    for (auto& stage : input.node->mod_fx) {
      if (count == limit || !is_mod_effect(stage.module.kind()) || stage.driver ||
          stage.mod_tap || !stage.children.empty()) {
        return false;
      }
      order[count++] = {&stage, 1};
    }
  }
  const unsigned mix = count;
  const auto visit = [&](const auto& self, insert_chain& chain, bool lanes) -> bool {
    for (auto& stage : chain) {
      const auto kind = stage.module.kind();
      const bool mixer = is_mixer(kind);
      const bool allowed = lanes ? kind == module_kind::lane : mixer || is_effect(kind);
      if (count == limit || !allowed || (owner && shared_only(kind))) {
        return false;
      }
      if (kind == module_kind::groups) {
        if (&chain != &stages || (owner && count != mix) || stage.children.empty()) {
          return false;
        }
      }
      if ((kind == module_kind::parallel && stage.children.size() < 2) ||
          (is_effect(kind) && !has_feedback_path(kind) && !stage.children.empty())) {
        return false;
      }

      const auto first = count++;
      if (!stage.children.empty() && !self(self, stage.children, mixer)) {
        return false;
      }
      order[first] = {&stage, count - first};
    }
    return true;
  };
  if (!visit(visit, stages, false)) {
    return false;
  }

  if (owner) {
    // the source mixer always precedes the amp. cross each parallel as one step.
    owner->mix_index = owner->amp_index = mix;
    const unsigned mixer = owner->inputs.initial != 0;
    if (owner->data.pre_amp > stages.size() - mixer) {
      return false;
    }
    for (unsigned i = 0; i < mixer + owner->data.pre_amp; ++i) {
      owner->amp_index += order[owner->amp_index].extent;
    }
  }

  // keep node addresses stable for edits and state transfer.
  auto& plan = owner ? owner->inserts : bus;
  plan.reserve(count);
  unsigned assigned = 0;
  for (unsigned i = 0; i < count; ++i) {
    auto& stage = *order[i].stage;
    auto& model = stage.module;
    auto& effect = plan.emplace_back(model, order[i].extent);
    if (owner && stereo_effect(model.kind())) {
      owner->stereo_inserts = true;
    }
    if (owner && i >= mix && model.kind() == module_kind::lane) {
      owner->branch_positions.push_back(&effect.controls);
    }
    if (!owner && (has_motion_output(model.kind()) || stage.parked_output)) {
      movements.outputs.push_back({model.id, i});
    }
    if (model.kind() == module_kind::groups) {
      effect.input_offset = assigned;
      effect.additive = i != mix;
      assigned += unsigned(stage.children.size());
    }
    if (stage.driver || stage.mod_tap) {
      if (!owner || !stage.driver || !is_filter(model.kind())) {
        return false;
      }
      auto& sources = owner->sources;
      auto from = std::ranges::find(sources, stage.driver, [](const source& s) {
        return s.controls.spec().id;
      });
      if (from == sources.end()) {
        return false;
      }
      const auto& input = *wiring[from - sources.begin()].node;
      const auto stop = input.mod_stop(stage.mod_tap);
      if (!stop) {
        return false;
      }
      auto& tap = connect_stop(from->stops, *stop).filter;
      if (!tap) {
        tap = owner->taps++;
      }
      effect.driver = tap;
    }
    if (!add(model, &effect.controls, owner)) {
      return false;
    }
    index.at(model.id).processor = &effect;
  }

  if (mix) {
    auto prefix = std::span(plan).first(mix);
    for (unsigned i = 0; i < wiring.size(); ++i) {
      const auto size = wiring[i].node->mod_fx.size();
      owner->sources[i].mod_fx = prefix.first(size);
      prefix = prefix.subspan(size);
    }
  }
  return true;
}

bool program::build_outputs(part& layer, path& result) {
  if (inputs.count() > limits::bus || layer.sends.size() > limits::bus) {
    return false;
  }
  result.outputs = inputs.count();
  result.destination = inputs.slot(layer.output);
  if (layer.output && (!result.destination || result.destination > inputs.initial)) {
    return false;
  }

  const auto count =
      std::ranges::count_if(layer.sends, [](const auto& send) { return send.from != 0; });
  result.copies.reserve(count);
  result.sends.reserve(layer.sends.size() - count);
  std::set<std::tuple<node_id, source_port, unsigned>> used;
  used.emplace(0, source_port::full, result.destination);

  for (auto& send : layer.sends) {
    const auto slot = inputs.slot(send.to);
    if (!slot || send.settings.kind() != module_kind::feed ||
        !used.emplace(send.from, send.outlet, slot).second) {
      return false;
    }

    target* control{};
    if (!send.from) {
      if (send.outlet != source_port::full) {
        return false;
      }
      control = &result.sends.emplace_back(target(send.settings), slot).controls;
    } else {
      auto source = std::ranges::find(result.sources, send.from, [](const auto& node) {
        return node.controls.spec().id;
      });
      if (source == result.sources.end()) {
        return false;
      }
      // an exchanged engine can temporarily lack the selected outlet.
      // keep the send editable and silent until it comes back.
      const bool split = send.outlet != source_port::full;
      if (!split || source->can_split) {
        source->copies.push_back({send.outlet, unsigned(result.copies.size())});
        source->copy_band |= split;
      }
      control = &result.copies.emplace_back(target(send.settings), slot).controls;
    }
    if (!add(send.settings, control, &result)) {
      return false;
    }
  }
  return true;
}

bool program::build_path(part& layer) {
  if (layer.settings.kind() != module_kind::part || layer.amp.kind() != module_kind::amp ||
      layer.sources.empty() || layer.sources.size() > limits::chain) {
    return false;
  }
  if (sound.pads.empty() ? layer.pad != 0 : !find_pad(layer.pad)) {
    return false;
  }

  auto& result = paths.emplace_back(layer);

  if (layer.rule) {
    // all rules are in place before the first path takes a reference.
    const auto rule =
        std::ranges::find(repeats, layer.rule, [](const auto& r) { return r.settings.id; });
    if (rule == repeats.end()) {
      return false;
    }
    result.rule = &*rule;
  }
  if (!add(layer.settings, nullptr, &result) || !add(layer.amp, &result.amp, &result)) {
    return false;
  }

  auto plan = wire_sources(layer.sources, layer.wires);
  if (plan.audio.empty()) {
    return false;
  }

  result.tuning = std::move(plan.pitch);
  result.sources.reserve(plan.audio.size());
  for (auto& [node, outputs, receives, stops] : plan.audio) {
    auto& source = result.sources.emplace_back(node->module);
    source.receives = receives;
    source.stops = std::move(stops);
    source.output.target = result.inputs.slot(node->output);
    if (node->output && !source.output.target) {
      return false;
    }
    source.can_split = has_band(node->module.kind());
    const auto band = node->band_output.value_or(node->output);
    source.band.target = result.inputs.slot(band);
    if ((node->band_output && !source.can_split) || (band && !source.band.target)) {
      return false;
    }
    if (!add(node->module, &source.controls, &result)) {
      return false;
    }
    index.at(node->module.id).generator = &source;

    source.outputs.reserve(outputs.size());
    for (const auto& wire : outputs) {
      auto& output = source.outputs.emplace_back(target(*wire.settings), wire.to);
      if (!add(*wire.settings, &output.controls, &result)) {
        return false;
      }
    }
  }

  for (const auto& link : plan.triggers) {
    result.sources[link.from].emits_triggers = true;
    result.sources[link.to].trigger_from = link.from;
  }
  return build_outputs(layer, result) && build_chain(layer.inserts, &result, plan.audio);
}

void path::reset() noexcept {
  std::ranges::fill(timing, part_timing{});
  for (auto& source : sources) {
    const auto kind = source.controls.spec().kind();
    for (unsigned slot = 0; slot < timing.size(); ++slot) {
      if (source.voices.free_running(slot, kind)) {
        source.voices.reset(slot);
      }
    }
  }
}

void source::start(part_voice member, bool played) noexcept {
  const auto& [note, slot] = member;
  const auto& spec = controls.spec();
  const auto& m = spec.values(note.scope);
  auto mode = is_oscillator(m.kind()) ? phase_mode(unsigned(m.restart())) : phase_mode::reset;
  if (!played && mode == phase_mode::resume) {
    mode = phase_mode::reset;
  }
  const auto voice_seed = note.seed() + member.index() * 0x85ebca6bu;
  // a partial keeps its texture when its group moves to another source.
  const auto seed =
      m.kind() == module_kind::bank ? voice_seed : spec.id * 0x9e3779b1u + voice_seed;
  for (auto& wire : outputs) {
    wire.motion[slot] = {};
  }
  voices.reset(slot, mode, seed);
}

void path::start(const voice& note) noexcept {
  each_member(note, [&](part_voice member) {
    auto& time = timing[member.slot];
    const bool played = time.attack == onset::started;
    time = {};
    for (auto& state : movements) {
      state.history[member.slot] = {};
    }
    for (auto& node : sources) {
      node.start(member, played);
    }
    for (auto& effect : inserts) {
      effect.reset(member.slot);
    }
    for (auto& copy : copies) {
      copy.reset(member.slot);
    }
  });
}

void path::rebind(const voices& notes) noexcept {
  reset();
  for (unsigned i = 0; i < notes.size(); ++i) {
    if (notes[i].playing.origin() == origin()) {
      start(notes[i]);
    }
  }
}

part_trigger path::trigger(
    control_values& current, part_voice member, const render_time* time, modulation_sink* sink
) const noexcept {
  const auto& [note, slot] = member;
  const auto& clock = timing[slot];
  const stack_position position{member.index(), stack(note.scope)};
  return amp.trigger(
      current,
      note.scope,
      note.controls,
      clock.duration,
      clock.beats,
      {time, movements, slot, position},
      sink
  );
}

} // namespace knf::player
