#include "knf/player/listen_band.hpp"

#include <algorithm>

namespace knf::player {

void listen_band::reset() noexcept {
  stages = {};
  current = target;
  remaining = 0;
}

void listen_band::tune(double hz, double rate, bool restart) noexcept {
  // two passes give about two semitones at half power. limit the
  // ringing time at the bottom of the plot for short drum hits.
  target = {hz / rate, std::max(18., .16 * hz) / rate};
  if (restart) {
    reset();
  } else {
    remaining = unsigned(.005 * rate);
  }
}

void listen_band::apply(dsp::stereo& audio, unsigned frames) noexcept {
  const auto filter = [&](unsigned i, const dsp::peak_response& response) {
    auto& left = audio.left[i];
    auto& right = audio.right[i];
    for (auto& stage : stages) {
      stage.left.step(left, response, &left);
      stage.right.step(right, response, &right);
    }
  };

  const auto moving = std::min(remaining, frames);
  if (moving) {
    remaining -= moving;
    const dsp::peak_sweep sweep(current, target, moving, remaining);
    for (unsigned i = 0; i < moving; ++i) {
      filter(i, sweep(i));
    }
  }
  for (unsigned i = moving; i < frames; ++i) {
    filter(i, current);
  }
}

} // namespace knf::player
