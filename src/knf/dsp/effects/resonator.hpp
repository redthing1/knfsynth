#pragma once

#include "knf/patch/module.hpp"

#include <span>

namespace knf::dsp {

struct resonance {
  double frequency, decay, level;
};

struct resonator_tuning {
  double pitch{}, geometry{}, stretch{}, damping{}, decay{}, position{};

  resonator_tuning() = default;
  resonator_tuning(const control_values&, double key) noexcept;

  bool operator==(const resonator_tuning&) const = default;
  resonance mode(const mode_shape&, unsigned index) const noexcept;
};

struct resonator_state {
  double tail_ms{};

  void run(
      module_view model,
      double key,
      double rate,
      std::span<float> audio,
      unsigned outlet = 0,
      std::span<float> monitor = {}
  ) noexcept;

private:
  mode_values real{}, imaginary{}, input{};
  mode_values x{}, y{};
  resonator_tuning current;
  mode_shape shape;
  double sample_rate{}, loss{};

  double excite(double sample, mode_values& output) noexcept;
  void retune(const resonator_tuning&, const mode_shape&, double rate) noexcept;
};

} // namespace knf::dsp
