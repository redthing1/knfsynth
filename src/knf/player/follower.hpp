#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/follower.hpp"
#include "knf/patch/module.hpp"

namespace knf::player {

struct followed_part {
  struct envelope {
    dsp::follower detector;
    double pending{}, value{}, input_peak{}, output_peak{};
  };

  struct reading {
    const module_spec& settings;
    unsigned slot;
    envelope state{};
  };

  node_id part;
  dsp::stereo audio{};
  std::vector<reading> listeners;

  explicit followed_part(node_id id) : part(id) {}

  void publish() noexcept;
  void sample(double rate, unsigned frames) noexcept;
};

} // namespace knf::player
