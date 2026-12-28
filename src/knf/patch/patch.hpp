#pragma once

#include "knf/patch/module.hpp"

#include <optional>
#include <utility>

namespace knf {

struct generator {
  module_spec module;
  node_id target{};  // audio-rate input to a second source on this path
  node_id output{};  // the audible signal can take a different path before the amp
  node_id follows{}; // zero tunes from the played note
  std::optional<node_id> band_output{}; // absent follows output, zero goes straight to the amp
};

// a mixer holds paths. each path holds its own insert chain.
struct insert_stage {
  module_spec module;
  std::vector<insert_stage> children;
  node_id driver{}; // audio from a source in the same part, before level and pan

  explicit insert_stage(module_spec spec) : module(std::move(spec)) {}
};

using insert_chain = std::vector<insert_stage>;

inline std::span<const insert_stage> group_lanes(const insert_chain& chain) noexcept {
  if (!chain.empty() && chain.front().module.kind() == module_kind::groups) {
    return chain.front().children;
  }
  return {};
}

struct group_send {
  module_spec settings;
  node_id to;
};

struct part {
  module_spec settings{module_kind::part};
  module_spec amp{module_kind::amp};
  node_id pad{};
  node_id rule{};
  node_id output{}; // zero goes straight to the common inserts
  std::vector<generator> sources;
  std::vector<group_send> sends;
  insert_chain inserts;
  unsigned pre_amp{}; // top-level inserts before the envelope, excluding source groups
};

enum class choke_mode { both, send, receive };

struct pad {
  module_spec settings{module_kind::pad};
  int key{};
  node_id choke{};
  choke_mode direction{choke_mode::both};

  bool cuts(const pad& other) const noexcept {
    return choke && choke == other.choke && direction != choke_mode::receive &&
           other.direction != choke_mode::send;
  }
};

struct route {
  module_spec settings{module_kind::route};
  node_id from{}, via{}, to{};
  unsigned port{};
};

struct patch {
  std::vector<part> parts;
  std::vector<pad> pads;
  std::vector<module_spec> modulators;
  std::vector<route> routes;
  insert_chain inserts;
  module_spec echo{module_kind::echo, ids::echo};
  module_spec output{module_kind::main, ids::main};

  // the first input carries parts going straight to the common inserts.
  unsigned group_inputs() const noexcept {
    const auto lanes = groups();
    return lanes.empty() ? 0 : 1 + unsigned(lanes.size());
  }

  std::span<const insert_stage> groups() const noexcept {
    return group_lanes(inserts);
  }
};
} // namespace knf
