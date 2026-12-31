#pragma once

#include "host/wasm/peaks.hpp"
#include "knf/dsp/trigger.hpp"
#include "knf/patch/patch.hpp"

namespace knf::host::plots {

enum class wave_view { trace, spectrum, capture, divided, stereo, pulse };

// one editor query owns its sources and returns a borrowed trace.
class waveform {
  std::vector<generator> sources;
  std::vector<audio_wire> wires;
  std::array<dsp::trigger_events, limits::chain> triggers;
  std::array<unsigned, limits::contacts> numbers;
  node_id excerpt{};
  source_peaks peaks;
  unsigned effect_count{};

public:
  static constexpr unsigned capacity = 4097;
  std::array<float, capacity> buffer;
  std::array<float, capacity> crossings, window;
  double clock_hz{}, span{};
  std::vector<float> captured;
  double frequency{};

  bool input(unsigned index, node_id follows, node_id trigger, module_spec);
  unsigned* hit_numbers();
  bool effect(module_spec);
  bool connect(node_id from, node_id to, int stop, control_values);
  const float* render(
      module_spec,
      node_id follows,
      unsigned count,
      double rate,
      double hz,
      double duration,
      double bpm,
      unsigned length,
      wave_view view,
      node_id clock
  );
};

} // namespace knf::host::plots
