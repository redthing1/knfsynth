#include "knf/player/program.hpp"
#include "knf/player/voices.hpp"
#include "knf/player/wiring.hpp"

#include <algorithm>

namespace knf::player {

bool program::build_chain(insert_chain& stages, path* owner) {
  // lay out a subtree in playing order. its extent lets the player skip it
  // or pass it to a branch without following names, allocating or sorting.
  struct location {
    insert_stage* stage;
    unsigned extent;
  };

  std::array<location, std::max(limits::chain, limits::bus)> order;
  const auto limit = owner ? limits::chain : limits::bus;
  unsigned count = 0;
  const auto visit = [&](const auto& self, insert_chain& chain, bool lanes) -> bool {
    for (auto& stage : chain) {
      const auto kind = stage.module.kind();
      const bool mixer = is_mixer(kind);
      const bool allowed = lanes ? kind == module_kind::lane : mixer || is_effect(kind);
      if (count == limit || !allowed || (owner && stereo_only(kind))) {
        return false;
      }
      // only the first stage can address individual sources or parts.
      if (kind == module_kind::groups && (count != 0 || stage.children.empty())) {
        return false;
      }
      if ((kind == module_kind::parallel && stage.children.size() < 2) ||
          (is_effect(kind) && !stage.children.empty())) {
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
    const unsigned mixer = !group_lanes(stages).empty();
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
  for (unsigned i = 0; i < count; ++i) {
    auto& stage = *order[i].stage;
    auto& model = stage.module;
    auto& effect = plan.emplace_back(model, order[i].extent);
    if (stage.driver) {
      if (!owner || !is_filter(model.kind())) {
        return false;
      }
      auto& sources = owner->sources;
      auto from = std::ranges::find(sources, stage.driver, [](const source& s) {
        return s.controls.spec().id;
      });
      if (from == sources.end()) {
        return false;
      }
      // every consumer can read the same tap after this source has played.
      if (!from->tap) {
        from->tap = owner->taps++;
      }
      effect.driver = from->tap;
    }
    if (!add(model, &effect.controls, owner)) {
      return false;
    }
    index.at(model.id).processor = &effect;
  }
  return true;
}

namespace {

// input zero always carries the direct sum.
unsigned input_for(std::span<const insert_stage> groups, node_id id) noexcept {
  if (!id) {
    return 0;
  }
  const auto group =
      std::ranges::find(groups, id, [](const auto& lane) { return lane.module.id; });
  return group == groups.end() ? 0 : 1 + unsigned(group - groups.begin());
}

} // namespace

bool program::build_outputs(part& layer, path& result) {
  const auto groups = sound.groups();
  if (groups.size() >= limits::bus || layer.sends.size() > groups.size()) {
    return false;
  }
  result.outputs = sound.group_inputs();
  result.destination = input_for(groups, layer.output);
  if (layer.output && !result.destination) {
    return false;
  }

  std::bitset<limits::bus> used;
  used.set(result.destination);
  result.sends.reserve(layer.sends.size());
  for (auto& send : layer.sends) {
    const auto slot = input_for(groups, send.to);
    if (!slot || used[slot] || send.settings.kind() != module_kind::feed) {
      return false;
    }
    used.set(slot);
    auto& wire = result.sends.emplace_back(target(send.settings), slot);
    if (!add(send.settings, &wire.controls, &result)) {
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
  if (!build_outputs(layer, result)) {
    return false;
  }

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

  auto plan = wire_sources(layer.sources);
  if (plan.audio.empty()) {
    return false;
  }

  const auto groups = group_lanes(layer.inserts);
  result.inputs = groups.empty() ? 0 : 1 + unsigned(groups.size());
  result.tuning = std::move(plan.pitch);
  result.sources.reserve(plan.audio.size());
  for (const auto& [node, feeds, receives] : plan.audio) {
    auto& source = result.sources.emplace_back(node->module);
    source.feeds = feeds;
    source.receives = receives;
    source.output.target = input_for(groups, node->output);
    if (node->output && !source.output.target) {
      return false;
    }
    const auto kind = node->module.kind();
    source.can_split =
        kind == module_kind::bank || kind == module_kind::wave || kind == module_kind::table;
    const auto band = node->band_output.value_or(node->output);
    source.band.target = input_for(groups, band);
    if ((node->band_output && !source.can_split) || (band && !source.band.target)) {
      return false;
    }
    if (!add(node->module, &source.controls, &result)) {
      return false;
    }
    index.at(node->module.id).generator = &source;
  }

  return build_chain(layer.inserts, &result);
}

void path::start(const voice& note) noexcept {
  auto& time = timing[note.slot];
  const bool played = time.attack == onset::started;
  time = {};
  for (auto& node : sources) {
    const auto& spec = node.controls.spec();
    const auto& m = spec.values(note.scope);
    auto mode = is_oscillator(m.kind()) ? phase_mode(unsigned(m.restart())) : phase_mode::reset;
    if (!played && mode == phase_mode::flow) {
      mode = phase_mode::reset;
    }
    const unsigned seed = spec.id * 0x9e3779b1u + note.strike_index;
    node.voices.reset(note.slot, mode, seed);
  }
  for (auto& effect : inserts) {
    effect.reset(note.slot);
  }
}

part_trigger path::trigger(
    control_values& current, const voice& note, const render_time* time
) const noexcept {
  const auto& clock = timing[note.slot];
  return amp.trigger(current, note.scope, note.controls, clock.duration, clock.beats, time);
}

} // namespace knf::player
