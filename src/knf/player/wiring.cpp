#include "knf/player/wiring.hpp"
#include "knf/dsp/sources/oscillator.hpp"

#include <algorithm>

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

source_plan wire_sources(std::span<generator> sources) {
  if (sources.size() > limits::chain) {
    return {};
  }
  source_plan plan;
  auto& order = plan.audio;
  order.reserve(sources.size());
  for (auto& node : sources) {
    if (!is_source(node.module.kind()) || (node.target && !is_oscillator(node.module.kind()))) {
      return {};
    }
    order.push_back({&node});
  }

  // use the first ready source to preserve the editor's mixing order.
  for (auto first = order.begin(); first != order.end(); ++first) {
    const auto ready = std::find_if(first, order.end(), [&](const auto& item) {
      return std::none_of(first, order.end(), [&](const auto& other) {
        return other.node->target == item.node->module.id;
      });
    });
    if (ready == order.end()) {
      return {};
    }
    std::rotate(first, ready, ready + 1);
  }

  for (auto it = order.begin(); it != order.end(); ++it) {
    const auto target = it->node->target;
    if (!target) {
      continue;
    }
    const auto dest = std::find_if(it + 1, order.end(), [&](const auto& other) {
      return other.node->module.id == target;
    });
    if (dest == order.end() || !is_oscillator(dest->node->module.kind())) {
      return {};
    }
    it->feeds = int(dest - order.begin());
    dest->receives = true;
  }
  if (!connect_pitch(plan)) {
    return {};
  }
  return plan;
}

void tune_sources(
    std::span<const pitch_link> links, std::span<source_parameters> sources
) noexcept {
  for (const auto& link : links) {
    const auto& parent = sources[link.from];
    sources[link.to].reference = dsp::tuned_hz(parent.model->values, parent.reference);
  }
}

} // namespace knf::player
