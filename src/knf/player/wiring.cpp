#include "knf/player/wiring.hpp"

#include <algorithm>

namespace knf::player {

std::vector<wired_source> wire_sources(std::span<generator> sources) {
  std::vector<wired_source> order;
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
  return order;
}

} // namespace knf::player
