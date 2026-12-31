#pragma once

#include "knf/dsp/follower.hpp"
#include "knf/patch/module.hpp"
#include "knf/player/voice_sum.hpp"

namespace knf::player {

struct mix_tap {
  struct envelope {
    dsp::follower detector;
    double pending{}, value{}, input_peak{}, output_peak{};
  };

  struct reading {
    const module_spec& settings;
    unsigned slot;
    envelope state{};
  };

  node_id source;
  voice_sum audio{};
  std::vector<reading> listeners;
  bool metered{};
  float maximum{};

  explicit mix_tap(node_id id) : source(id) {}

  void publish() noexcept;
  void finish(double rate, unsigned frames) noexcept;
};

} // namespace knf::player
