#include "knf/player/program.hpp"
#include "knf/player/voices.hpp"
#include "knf/player/wiring.hpp"

#include <algorithm>

namespace knf::player {

bool program::build_path(part& layer) {
  if (layer.settings.kind() != module_kind::part || layer.amp.kind() != module_kind::amp ||
      layer.sources.empty() || layer.sources.size() > limits::chain ||
      layer.inserts.size() > limits::chain) {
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

  result.inserts.reserve(layer.inserts.size());
  for (auto& model : layer.inserts) {
    if (!is_effect(model.kind())) {
      return false;
    }
    auto& effect = result.inserts.emplace_back(model);
    if (!bind(model, &effect.controls)) {
      return false;
    }
    auto& entry = index.at(model.id);
    entry.processor = &effect;
    entry.owner = &result;
  }
  return true;
}

void path::reset(unsigned voice) noexcept {
  timing[voice] = {};
  for (auto& node : sources) {
    node.voices.reset(voice);
  }
  for (auto& effect : inserts) {
    effect.processor.reset(voice);
  }
}

part_trigger path::trigger(control_values& current, const voice& note) const noexcept {
  return amp.trigger(current, note.scope, note.controls, timing[note.slot].duration);
}

} // namespace knf::player
