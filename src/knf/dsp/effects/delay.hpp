#pragma once

#include "knf/dsp/effects/feedback.hpp"
#include "knf/patch/module.hpp"

#include <memory>

namespace knf::dsp {

struct delay_taps {
  double left, right, feedback, width;

  delay_taps(const control_values&, double bpm) noexcept;
  sample_pair send(sample_pair x) const noexcept;
};

class delay {
  struct tap {
    double samples{}, next{}, blend{}, increment{}, level{};
    std::unique_ptr<float[]> history;

    tap();

    double distance(double target) const noexcept;
    double read(double delay, unsigned head, unsigned filled, unsigned size) const noexcept;
    double follow(
        double target, double step, double tone, unsigned head, unsigned filled, unsigned size
    ) noexcept;
  };

  tap left, right;
  unsigned head{}, filled{};
  feedback_guard guard;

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
