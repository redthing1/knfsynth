#pragma once

#include "knf/dsp/sources/source.hpp"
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

// Hit times travel on their own path. A Sample can receive them even
// when the striking sound has no audio connection or direct level.
struct source_ports {
  bool audio{}, emits{};
  std::optional<unsigned> trigger_from{};

  const dsp::source_input* bind(
      unsigned index,
      dsp::source_input& input,
      dsp::source_output& output,
      std::span<dsp::trigger_events> hits
  ) const noexcept {
    if (trigger_from) {
      input.events = hits[*trigger_from].read();
    }
    output.events = emits ? &hits[index] : nullptr;
    if (output.events) {
      output.events->clear();
    }
    return audio || trigger_from ? &input : nullptr;
  }
};

struct wired_source {
  generator* node{};
  std::vector<wired_input> outputs;
  source_ports ports{};
  modulation_stops stops{};
};

// pitch is a control dependency. a follower may supply audio to the
// oscillator it follows, so tuning and audio each have their own order.
struct source_link {
  unsigned from, to;
};

struct source_plan {
  std::vector<wired_source> audio;
  std::vector<source_link> pitch;
};

source_plan wire_sources(std::span<generator>, std::span<audio_wire>);

struct source_parameters {
  std::optional<module_view> model;
  double reference;
  std::span<const double> glide;
  std::array<double, dsp::quantum> tuned;
};

void tune_sources(std::span<const source_link>, std::span<source_parameters>) noexcept;

} // namespace knf::player
