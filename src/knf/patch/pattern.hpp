#pragma once

#include "knf/patch/module.hpp"

namespace knf {

// the audition performance can travel with a sound without belonging to its signal path.
struct step {
  module_spec settings{module_kind::event};
  unsigned position{};
  node_id pad{};
  bool alternate{};

  struct hold {
    node_id target;
    double value;
  };

  std::vector<hold> holds;

  bool tied(unsigned steps) const noexcept {
    return !pad && settings.base.tie() && settings.base.hold() >= steps;
  }
};

struct phrase {
  unsigned steps{16};
  std::vector<step> notes;
};

struct pattern {
  module_spec clock{module_kind::transport, ids::loop};
  phrase grid;
};

} // namespace knf
