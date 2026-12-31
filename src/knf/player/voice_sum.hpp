#pragma once

#include "knf/dsp/block.hpp"
#include "knf/patch/catalog.hpp"

namespace knf::player {

// A voice can be reassigned before its envelope reaches zero. Keep just
// the contribution at the edge of the block, before any shared processing.
struct voice_sum : dsp::stereo {
  std::array<dsp::sample_pair, limits::voices> last{};
  dsp::sample_pair previous{}, release{};
  double remaining{};

  void begin(unsigned frames, unsigned stolen, double rate) noexcept;

  void remember(unsigned index, unsigned end, const dsp::stereo& mix) noexcept {
    auto& part = last[index];
    part.left += mix.left[end] - previous.left;
    part.right += mix.right[end] - previous.right;
    previous = {mix.left[end], mix.right[end]};
  }
};

} // namespace knf::player
