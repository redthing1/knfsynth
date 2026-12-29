#pragma once

namespace knf::dsp {

// sample both arms at the point where they meet. a wet match should stay
// useful at any mix, even if the two arms partly cancel one another.
struct wet_meter {
  double dry{}, wet{};

  void sample(double input, double processed) noexcept {
    dry += input * input;
    wet += processed * processed;
  }

  void include(wet_meter block, double gain = 1) noexcept {
    dry += block.dry;
    wet += block.wet / (gain * gain);
  }
};
} // namespace knf::dsp
