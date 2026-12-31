#include "knf/player/wiring.hpp"
#include "knf/dsp/sources/oscillator.hpp"

#include <algorithm>
#include <bitset>

namespace knf::player {

namespace {

bool connect_pitch(source_plan& plan) {
  enum class visit { fresh, pending, tuned };
  std::array<visit, limits::chain> state{};
  const auto& sources = plan.audio;
  const auto follow = [&](const auto& self, unsigned index) -> bool {
    if (state[index] != visit::fresh) {
      return state[index] == visit::tuned;
    }
    state[index] = visit::pending;
    const auto& node = *sources[index].node;
    if (node.follows) {
      const auto parent = std::ranges::find_if(sources, [&](const auto& s) {
        return s.node->module.id == node.follows;
      });
      if (parent == sources.end() || !is_oscillator(node.module.kind()) ||
          !is_oscillator(parent->node->module.kind())) {
        return false;
      }
      const auto from = unsigned(parent - sources.begin());
      if (!self(self, from)) {
        return false;
      }
      plan.pitch.push_back({from, index});
    }
    state[index] = visit::tuned;
    return true;
  };

  for (unsigned i = 0; i < sources.size(); ++i) {
    if (!follow(follow, i)) {
      return false;
    }
  }
  return true;
}

} // namespace

// consumers at the same point share one signal. keep the stops in
// processing order so playback can advance in place, without rewinding.
modulation_stop& connect_stop(modulation_stops& stops, unsigned after) {
  const auto it = std::ranges::lower_bound(stops, after, {}, &modulation_stop::after);
  if (it != stops.end() && it->after == after) {
    return *it;
  }
  return *stops.insert(it, {after});
}

source_plan wire_sources(std::span<generator> sources, std::span<audio_wire> wires) {
  if (sources.size() > limits::chain || wires.size() > limits::routes) {
    return {};
  }
  for (const auto& s : sources) {
    if (!is_source(s.module.kind())) {
      return {};
    }
  }

  const auto index = [&](node_id id) {
    const auto it = std::ranges::find(sources, id, [](const auto& s) { return s.module.id; });
    return unsigned(it - sources.begin());
  };

  // include dormant edges in the cycle check. restoring a parked
  // oscillator or unmuting a wire must never create a feedback loop.
  using mask = std::bitset<limits::chain>;
  std::array<mask, limits::chain> inputs{};
  for (const auto& wire : wires) {
    const auto from = index(wire.from);
    if (wire.settings.kind() != module_kind::wire || from == sources.size() ||
        !sources[from].can_be([&](module_kind k) { return wire.accepts(k); })) {
      return {};
    }
    if (wire.audio_only) {
      for (const auto scope : {stroke::shared, stroke::main, stroke::alternate}) {
        if (!oscillator_input::accepts_samples(wire.settings.values(scope).link())) {
          return {};
        }
      }
    }
    if (wire.to) {
      const auto to = index(wire.to);
      if (to == sources.size() || !sources[to].can_be(is_oscillator) || inputs[to][from]) {
        return {};
      }
      inputs[to][from] = true;
    }
  }

  // take the first ready source to preserve summation order on existing sounds.
  source_plan plan;
  auto& order = plan.audio;
  order.reserve(sources.size());
  mask ready;
  while (order.size() < sources.size()) {
    unsigned i = 0;
    while (i < sources.size() && (ready[i] || (inputs[i] & ~ready).any())) {
      ++i;
    }
    if (i == sources.size()) {
      return {};
    }

    ready[i] = true;
    order.push_back({&sources[i], {}});
  }

  // an impact source cannot also be an oscillator. order its events before the
  // receiver without imposing a cycle on a parked oscillator's audio wires.
  if (std::ranges::any_of(sources, [](const auto& s) { return s.module.trigger_from; })) {
    std::stable_partition(order.begin(), order.end(), [](const auto& entry) {
      return is_impact_source(entry.node->module.kind());
    });
  }

  std::array<unsigned, limits::chain> position{};
  for (unsigned i = 0; i < order.size(); ++i) {
    position[order[i].node - sources.data()] = i;
  }

  for (unsigned to = 0; to < order.size(); ++to) {
    const auto& node = order[to].node->module;
    if (!node.trigger_from) {
      continue;
    }
    const auto from = index(node.trigger_from);
    if (node.kind() != module_kind::take || from == sources.size() ||
        node.trigger_from == node.id) {
      return {};
    }
    if (is_impact_source(sources[from].module.kind())) {
      order[position[from]].ports.emits = true;
      order[to].ports.trigger_from = position[from];
    } else if (!sources[from].can_be(is_impact_source)) {
      return {};
    }
  }

  for (auto& wire : wires) {
    auto& from = order[position[index(wire.from)]];
    const auto stop = from.node->mod_stop(wire.mod_tap);
    if (!stop) {
      return {};
    }
    auto& out = from.outputs.emplace_back();
    out.settings = &wire.settings;
    if (wire.to) {
      const auto to = position[index(wire.to)];
      if (wire.accepts(from.node->module.kind()) &&
          is_oscillator(order[to].node->module.kind())) {
        connect_stop(from.stops, *stop).wires.push_back(unsigned(from.outputs.size() - 1));
        out.to = to;
        order[to].ports.audio = true;
      }
    }
  }

  if (!connect_pitch(plan)) {
    return {};
  }
  return plan;
}

void tune_sources(
    std::span<const source_link> links, std::span<source_parameters> sources
) noexcept {
  for (const auto& link : links) {
    const auto& parent = sources[link.from];
    auto& child = sources[link.to];
    const dsp::oscillator_tuning tuning(parent.model->values, parent.reference);
    child.reference = tuning.hz();
    // A fixed Hz offset belongs to the parent, outside the pitch ratio.
    for (unsigned i = 0; i < parent.glide.size(); ++i) {
      child.tuned[i] = tuning.hz(parent.glide[i]) / child.reference;
    }
    child.glide = std::span(child.tuned).first(parent.glide.size());
  }
}

} // namespace knf::player
