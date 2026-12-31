#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/peak.hpp"

namespace knf::player {

// one stereo pair follows the frequency cursor, after the tapped signal
// has been summed. nothing here can enter a voice or a feedback path.
class listen_band {
  struct stage {
    dsp::peak_memory left, right;
  };

  std::array<stage, 2> stages{};
  dsp::peak_response current, target;
  unsigned remaining{};

public:
  bool active() const noexcept {
    return target.share != 0;
  }

  void reset() noexcept;
  void tune(double hz, double rate, bool restart) noexcept;
  void apply(dsp::stereo&, unsigned frames) noexcept;
};

} // namespace knf::player
