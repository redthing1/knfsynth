#pragma once

#include <algorithm>
#include <array>

namespace knf::dsp {

constexpr double minimum_rate = 8000;
constexpr double maximum_rate = 384000;
constexpr unsigned quantum = 64;
using sample_block = std::array<float, quantum>;

struct sample_pair {
  double left, right;
};

struct stereo {
  sample_block left, right;

  void clear(unsigned frames) noexcept {
    std::fill_n(left.begin(), frames, 0);
    std::fill_n(right.begin(), frames, 0);
  }

  void add(unsigned i, sample_pair sample) noexcept {
    left[i] += sample.left;
    right[i] += sample.right;
  }
};

} // namespace knf::dsp
