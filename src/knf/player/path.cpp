#include "knf/player/program.hpp"
#include "knf/player/voices.hpp"
#include "knf/player/wiring.hpp"

#include <algorithm>

namespace knf::player {

bool program::build_chain(insert_chain& stages, path* owner) {
  // lay out a subtree in playing order. its extent lets the player skip it
  // or pass it to a branch without following names, allocating or sorting.
  struct location {
    module_spec* module;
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
      // only the start of the shared chain still has distinct part sums.
      if (kind == module_kind::groups && (owner || count != 0 || stage.children.empty())) {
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
      order[first] = {&stage.module, count - first};
    }
    return true;
  };
  if (!visit(visit, stages, false)) {
    return false;
  }

  // keep node addresses stable for edits and state transfer.
  auto& plan = owner ? owner->inserts : bus;
  plan.reserve(count);
  for (unsigned i = 0; i < count; ++i) {
    auto& model = *order[i].module;
    if (owner && owner->data.pad) {
      model.enable_strokes();
    }
    auto& effect = plan.emplace_back(model, order[i].extent);
    if (!add(model, &effect.controls)) {
      return false;
    }
    auto& entry = index.at(model.id);
    entry.processor = &effect;
    entry.owner = owner;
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

  auto bind = [&](module_spec& spec, target* controls = nullptr) {
    if (layer.pad) {
      spec.enable_strokes();
    }
    return add(spec, controls);
  };

  auto& result = paths.emplace_back(layer);
  if (layer.output) {
    const auto groups = sound.groups();
    const auto group = std::ranges::find(groups, layer.output, [](const auto& lane) {
      return lane.module.id;
    });
    if (group == groups.end()) {
      return false;
    }
    result.destination = 1 + unsigned(group - groups.begin());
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
  if (!bind(layer.settings) || !bind(layer.amp, &result.amp)) {
    return false;
  }

  index.at(layer.settings.id).owner = &result;
  index.at(layer.amp.id).owner = &result;

  const auto order = wire_sources(layer.sources);
  if (order.empty()) {
    return false;
  }

  result.sources.reserve(order.size());
  for (const auto& [node, feeds, receives] : order) {
    auto& source = result.sources.emplace_back(node->module);
    source.feeds = feeds;
    source.receives = receives;
    if (!bind(node->module, &source.controls)) {
      return false;
    }
    auto& entry = index.at(node->module.id);
    entry.generator = &source;
    entry.owner = &result;
  }

  return build_chain(layer.inserts, &result);
}

void path::reset(unsigned voice) noexcept {
  timing[voice] = {};
  for (auto& node : sources) {
    node.voices.reset(voice);
  }
  for (auto& effect : inserts) {
    effect.reset(voice);
  }
}

part_trigger path::trigger(control_values& current, const voice& note) const noexcept {
  return amp.trigger(current, note.scope, note.controls, timing[note.slot].duration);
}

} // namespace knf::player
