#pragma once

#include "knf/dsp/block.hpp"
#include "knf/patch/module.hpp"

namespace knf::dsp {

struct delay_taps {
  double left, right, feedback;

  delay_taps(const control_values&, double bpm) noexcept;
};

class delay {
  struct tap {
    double samples{}, level{};
    std::vector<float> history;

    void follow(double target, double tone, unsigned head, unsigned filled) noexcept;
  };

  tap left, right;
  unsigned head{}, filled{};

public:
  explicit delay(double sample_rate);
  void reset() noexcept;
  void process(
      const control_values&,
      double rate,
      double bpm,
      unsigned frames,
      const stereo& send,
      stereo& wet
  ) noexcept;
};

} // namespace knf::dsp
