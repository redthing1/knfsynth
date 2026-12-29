#pragma once

#include "knf/dsp/effects/stereo.hpp"
#include "knf/dsp/random.hpp"

#include <memory>

namespace knf::dsp {

// Two overlapping readers share one stereo offset. The caller chooses
// where a slice starts relative to the sound's intended arrival.
class pitch_slices {
  struct frame {
    float left, right;
  };

  struct head {
    double age{}, step{}, band{};
  };

  struct {
    unsigned tick{}, filled{}, elapsed{}, overlap{}, next{};
    head fading, rising;
  } state;

  unsigned capacity;
  std::unique_ptr<frame[]> history;

  frame past(unsigned age) const noexcept;
  sample_pair sample(head&) const noexcept;
  double match(double age, unsigned radius, double rate) const noexcept;

public:
  explicit pitch_slices(double seconds);

  void reset() noexcept {
    state = {};
  }

  bool empty() const noexcept {
    return state.filled == 0;
  }

  bool ready() const noexcept {
    return state.elapsed == state.overlap;
  }

  void push(sample_pair x) noexcept;
  void launch(
      double rate, unsigned hop, double ratio, double lead, double blur = 0, double scatter = 0
  ) noexcept;
  sample_pair next() noexcept;
};

class pitch_shift {
  pitch_slices slices;
  noise_random random;
  stereo_levels mix;

public:
  pitch_shift();

  void reset() noexcept {
    slices.reset();
    random = {};
    mix = {};
  }

  void run(const control_values&, double rate, stereo_block) noexcept;
};

} // namespace knf::dsp
