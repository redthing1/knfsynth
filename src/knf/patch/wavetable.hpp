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
  static constexpr unsigned guard = 4;

  struct point {
    double at{};
    cycle samples;
  };

  struct interval {
    const float* first;
    const float* second;
    double start, end;
  };

  struct band {
    unsigned harmonics;
    unsigned length;
    unsigned offset;
  };

  static std::span<const band> bands() noexcept;
  static cycle from_period(std::span<const float> samples) noexcept;

  explicit wavetable(std::span<const point>, const wavetable* previous = nullptr);

  unsigned size() const noexcept {
    return unsigned(frames.size());
  }

  interval at(double position) const noexcept;

  double position(unsigned i) const noexcept {
    return frames[i].at;
  }

private:
  struct frame {
    cycle original;
    std::vector<float> data;

    explicit frame(const cycle&);
  };

  struct key {
    double at;
    std::shared_ptr<const frame> wave;
  };

  std::vector<key> frames;
};

} // namespace knf
