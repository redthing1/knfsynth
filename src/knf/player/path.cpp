#include "knf/player/program.hpp"

#include <algorithm>

namespace knf::player {
namespace {

// preserve the editor order wherever audio-rate dependencies allow it.
std::vector<generator*> order_sources(part& layer) {
  std::vector<generator*> pending, ordered;
  for (auto& node : layer.sources) {
    if (!is_source(node.module.kind) || (node.target && !is_oscillator(node.module.kind))) {
      return {};
    }
    pending.push_back(&node);
  }

  while (!pending.empty()) {
    auto ready = std::find_if(pending.begin(), pending.end(), [&](auto* node) {
      return std::none_of(pending.begin(), pending.end(), [&](auto* other) {
        return other->target == node->module.id;
      });
    });
    if (ready == pending.end()) {
      return {};
    }

    ordered.push_back(*ready);
    pending.erase(ready);
  }
  return ordered;
}

bool link_sources(std::span<generator* const> nodes, std::span<source> sources) {
  for (unsigned i = 0; i < nodes.size(); ++i) {
    const auto id = nodes[i]->target;
    if (!id) {
      continue;
    }

    const auto dest = std::find_if(nodes.begin() + i + 1, nodes.end(), [=](auto* node) {
      return node->module.id == id;
    });
    if (dest == nodes.end() || !is_oscillator((*dest)->module.kind)) {
      return false;
    }

    const auto index = dest - nodes.begin();
    sources[i].feeds = int(index);
    sources[index].receives = true;
  }
  return true;
}

} // namespace

bool program::build_path(part& layer) {
  if (layer.settings.kind != module_kind::part || layer.amp.kind != module_kind::amp ||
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
    result.rule = find(layer.rule);
    if (!result.rule || result.rule->kind != module_kind::repeat) {
      return false;
    }
  }
  if (!bind(layer.settings) || !bind(layer.amp, &result.amp)) {
    return false;
  }

  const auto order = order_sources(layer);
  if (order.empty()) {
    return false;
  }

  result.sources.reserve(order.size());
  for (auto* node : order) {
    auto& source = result.sources.emplace_back(node->module);
    if (!bind(node->module, &source.controls)) {
      return false;
    }
    auto& entry = index.at(node->module.id);
    entry.generator = &source;
    entry.pad = layer.pad;
  }

  result.inserts.reserve(layer.inserts.size());
  for (auto& model : layer.inserts) {
    if (!is_effect(model.kind)) {
      return false;
    }
    auto& effect = result.inserts.emplace_back(model);
    if (!bind(model, &effect.controls)) {
      return false;
    }
    auto& entry = index.at(model.id);
    effect.amp = &result.amp;
    entry.processor = &effect;
    entry.pad = layer.pad;
  }
  return link_sources(order, result.sources);
}

void path::reset(unsigned voice) noexcept {
  for (auto& node : sources) {
    node.voices[voice].reset(node.controls.spec().kind);
  }
  for (auto& effect : inserts) {
    effect.reset(voice);
  }
}

void insert::prepare(unsigned channels) {
  memory.resize(channels);
  if (is_filter(controls.spec().kind)) {
    changes.resize(channels);
  }
}

void insert::reset(unsigned channel) noexcept {
  memory[channel] = {};
  if (!changes.empty()) {
    changes[channel].kind = {};
  }
}

void insert::run(
    unsigned channel, module_view model, double key, double rate, std::span<float> audio
) noexcept {
  auto& processor = memory[channel];
  if (changes.empty() || !is_filter(changes[channel].kind)) {
    processor.process(model, key, rate, audio);
    return;
  }

  auto& change = changes[channel];
  dsp::sample_block previous;
  std::copy(audio.begin(), audio.end(), previous.begin());
  processor.process(model, key, rate, audio);
  change.apply({previous.data(), audio.size()}, audio, key, rate);
  if (change.elapsed >= rate * .006) {
    change.kind = {};
  }
}
} // namespace knf::player
