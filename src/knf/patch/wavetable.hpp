#pragma once

#include "knf/patch/catalog.hpp"

#include <array>
#include <memory>
#include <span>
#include <vector>

namespace knf {

// a patch stores ordinary cycles. prepare several bandwidths of each once,
// shared by every key, unison member and stroke that uses the same drawing.
class wavetable {
public:
  using cycle = std::array<float, limits::cycle_samples>;

  struct band {
    unsigned harmonics;
    unsigned length;
    unsigned offset;
  };

  static std::span<const band> bands() noexcept;

  explicit wavetable(std::span<const cycle>, const wavetable* previous = nullptr);

  unsigned size() const noexcept {
    return unsigned(frames.size());
  }

  const float* operator[](unsigned index) const noexcept {
    return frames[index]->data.data();
  }

private:
  struct frame {
    cycle original;
    std::vector<float> data;

    explicit frame(const cycle&);
  };

  std::vector<std::shared_ptr<const frame>> frames;
};

} // namespace knf
