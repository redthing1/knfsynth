#pragma once

#include "knf/patch/patch.hpp"

namespace knf::player {

// the player and the waveform inspector use the same dependency order.
struct wired_source {
  generator* node{};
  int feeds{-1};
  bool receives{};
};

// pitch is a control dependency. a follower may supply audio to the
// oscillator it follows, so tuning and audio each have their own order.
struct pitch_link {
  unsigned from, to;
};

struct source_plan {
  std::vector<wired_source> audio;
  std::vector<pitch_link> pitch;
};

source_plan wire_sources(std::span<generator>);

struct source_parameters {
  std::optional<module_view> model;
  double reference;
};

void tune_sources(std::span<const pitch_link>, std::span<source_parameters>) noexcept;

} // namespace knf::player
