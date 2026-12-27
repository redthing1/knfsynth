#pragma once

#include "knf/patch/patch.hpp"

namespace knf::player {

// the player and the waveform inspector use the same dependency order.
struct wired_source {
  generator* node{};
  int feeds{-1};
  bool receives{};
};

std::vector<wired_source> wire_sources(std::span<generator>);

} // namespace knf::player
