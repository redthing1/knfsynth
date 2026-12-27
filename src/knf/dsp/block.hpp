#pragma once

#include <algorithm>
#include <array>

namespace knf::dsp {

constexpr unsigned quantum = 64;
using sample_block = std::array<float, quantum>;

struct stereo {
  sample_block left, right;

  void clear(unsigned frames) noexcept {
    std::fill_n(left.begin(), frames, 0);
    std::fill_n(right.begin(), frames, 0);
  }

  void add(unsigned i, double value, double l, double r) noexcept {
    left[i] += value * l;
    right[i] += value * r;
  }
};

} // namespace knf::dsp
