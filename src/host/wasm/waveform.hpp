#pragma once

#include "knf/patch/patch.hpp"

namespace knf::host::plots {

// one editor query owns its sources and returns a borrowed, pre-fader trace.
class waveform {
  std::vector<generator> sources;

public:
  std::array<float, 513> samples;

  bool input(unsigned index, unsigned target, control_values, const harmonic_frames&);
  const float* render(control_values, unsigned count, double rate, double hz, double duration);
};

} // namespace knf::host::plots
