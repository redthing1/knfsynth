#pragma once

#include "knf/dsp/block.hpp"
#include "knf/patch/module.hpp"

namespace knf::dsp {

struct delay_taps {
  double left, right, feedback;

  explicit delay_taps(const control_values& m, double rate) noexcept
      : left(m.time() * rate * .001), right(left * (1 + m.spread() * .006)),
        feedback(m.feedback() * .0095) {}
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
      const control_values&, double rate, unsigned frames, const stereo& send, stereo& wet
  ) noexcept;
};

} // namespace knf::dsp
