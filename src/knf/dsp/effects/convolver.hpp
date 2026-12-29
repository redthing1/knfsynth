#pragma once

#include "knf/dsp/effects/stereo.hpp"
#include "knf/patch/module.hpp"

#include <memory>

namespace knf::dsp {

class convolver {
  struct network;
  std::unique_ptr<network> data;

public:
  convolver();
  ~convolver();
  convolver(convolver&&) noexcept;
  convolver& operator=(convolver&&) noexcept;

  void reset() noexcept;
  void run(module_view, double rate, stereo_block) noexcept;

  // The editor and the processor use the same resampled, tapered impulse.
  static constexpr unsigned capacity =
      unsigned(maximum_rate * .002 * port(module_kind::convolve, "time")->maximum);
  static unsigned response(
      const control_values&,
      std::span<const float> input,
      double input_rate,
      double rate,
      std::span<float> output
  ) noexcept;
};

} // namespace knf::dsp
