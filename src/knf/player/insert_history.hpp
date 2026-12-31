#pragma once

#include "knf/dsp/block.hpp"
#include "knf/patch/catalog.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <span>
#include <vector>

namespace knf::player {

struct insert_range {
  node_id first{}, last{};

  bool operator==(const insert_range&) const = default;
};

// one history for the watched path, independent of the listening tap.
// input and output always advance together, including on silent paths.
class insert_history {
  struct frame {
    std::array<float, 2> input, output;
  };

  std::vector<frame> data;
  insert_range target;
  unsigned first{}, end{}, valid{}, audible{};

public:
  explicit insert_history(unsigned capacity) : data(capacity) {}

  insert_range range() const noexcept {
    return target;
  }

  void select(insert_range) noexcept;
  void clear() noexcept;
  void begin(unsigned frames) noexcept;

  template <std::size_t n>
  void capture(
      bool before,
      const std::array<dsp::sample_block*, n>& audio,
      unsigned offset,
      unsigned frames
  ) noexcept {
    const auto mask = unsigned(data.size() - 1);
    float peak = 0;
    for (unsigned i = 0; i < frames; ++i) {
      auto& pair = data[(first + offset + i) & mask];
      auto& side = before ? pair.input : pair.output;
      side = {(*audio.front())[i], (*audio.back())[i]};
      peak = std::max(peak, std::max(std::abs(side.front()), std::abs(side.back())));
    }
    // stop transferring and transforming silent windows.
    if (peak > 1e-6f) {
      audible = unsigned(data.size());
    }
  }

  // consecutive input/output pairs in channel order. a mono signal only
  // needs the first pair. return the number of samples written.
  unsigned copy_to(std::span<float>) const noexcept;
};

} // namespace knf::player
