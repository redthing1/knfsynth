#pragma once

#include "knf/dsp/block.hpp"
#include "knf/patch/module.hpp"

#include <memory>
#include <span>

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

public:
  void reset() noexcept;
  void run(
      const control_values&, double rate, double bpm, std::span<float> l, std::span<float> r
  ) noexcept;
};

} // namespace knf::dsp
