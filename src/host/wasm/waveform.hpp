#pragma once

#include "host/wasm/peaks.hpp"
#include "knf/patch/patch.hpp"

namespace knf::host::plots {

// one editor query owns its sources and returns a borrowed, pre-fader trace.
class waveform {
  std::vector<generator> sources;
  source_peaks peaks;

public:
  std::array<float, 4097> buffer;
  double frequency{};

  bool input(unsigned index, node_id target, node_id follows, module_spec);
  const float* render(
      module_spec,
      node_id follows,
      unsigned count,
      double rate,
      double hz,
      double duration,
      unsigned length,
      bool spectrum
  );
};

} // namespace knf::host::plots
