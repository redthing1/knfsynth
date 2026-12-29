#pragma once

#include "knf/dsp/effects/stereo.hpp"
#include "knf/dsp/random.hpp"

#include <memory>

namespace knf::dsp {

class pitch_shift {
  struct frame {
    float left, right;
  };

  struct head {
    double age{}, step{}, band{};
  };

  struct {
    unsigned tick{}, filled{}, elapsed{}, overlap{}, next{};
    head fading, rising;
    noise_random random;
    stereo_levels mix;
  } state;

  std::unique_ptr<frame[]> history;

  frame past(unsigned age) const noexcept;
  sample_pair sample(head&) const noexcept;
  double match(double age, unsigned radius, double rate) const noexcept;
  void launch(const control_values&, double rate) noexcept;

public:
  pitch_shift();

  void reset() noexcept {
    state = {};
  }

  void run(const control_values&, double rate, stereo_block) noexcept;
};

} // namespace knf::dsp
