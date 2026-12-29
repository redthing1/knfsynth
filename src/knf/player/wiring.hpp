#pragma once

#include "knf/patch/patch.hpp"

namespace knf::player {

// the player and the waveform inspector use the same dependency order.
struct wired_input {
  module_spec* settings{};
  std::optional<unsigned> to;
};

struct modulation_stop {
  unsigned after;
  std::optional<unsigned> filter{};
  std::vector<unsigned> wires{};
};

using modulation_stops = std::vector<modulation_stop>;
modulation_stop& connect_stop(modulation_stops&, unsigned after);

struct wired_source {
  generator* node{};
  std::vector<wired_input> outputs;
  bool receives{};
  modulation_stops stops{};
};

// pitch is a control dependency. a follower may supply audio to the
// oscillator it follows, so tuning and audio each have their own order.
struct source_link {
  unsigned from, to;
};

struct source_plan {
  std::vector<wired_source> audio;
  std::vector<source_link> pitch, triggers;
};

source_plan wire_sources(std::span<generator>, std::span<audio_wire>);

struct source_parameters {
  std::optional<module_view> model;
  double reference;
};

void tune_sources(std::span<const source_link>, std::span<source_parameters>) noexcept;

} // namespace knf::player
