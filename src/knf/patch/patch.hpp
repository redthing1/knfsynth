#pragma once

#include "knf/patch/module.hpp"

namespace knf {

struct generator {
  module_spec module;
  node_id target{}; // audio-rate input to a second source on this path
};

struct part {
  module_spec settings{module_kind::part};
  module_spec amp{module_kind::amp};
  node_id pad{};
  node_id rule{};
  std::vector<generator> sources;
  std::vector<module_spec> inserts;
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
  std::vector<module_spec> inserts;
  module_spec echo{module_kind::echo, ids::echo};
  module_spec output{module_kind::main, ids::main};
};
} // namespace knf
