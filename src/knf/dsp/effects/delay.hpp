#pragma once

#include "knf/dsp/effects/stereo.hpp"
#include "knf/patch/module.hpp"

#include <memory>

namespace knf::dsp {

struct delay_taps {
  double left, right, feedback;

  delay_taps(const control_values&, double bpm) noexcept;
};

class delay {
  struct tap {
    double samples{}, level{};
    std::unique_ptr<float[]> history;

    tap();

    void follow(
        double target, double tone, unsigned head, unsigned filled, unsigned size
    ) noexcept;
  };

  tap left, right;
  unsigned head{}, filled{};
  double reserve{}, limit{1};

  double protect(
      sample_pair dry, sample_pair before, sample_pair after, double release
  ) noexcept;

public:
  void reset() noexcept;
  void run(
      const control_values&,
      double rate,
      double bpm,
      stereo_block,
      feedback_path* path = nullptr,
      unsigned outlet = 0
  ) noexcept;
};

} // namespace knf::dsp
