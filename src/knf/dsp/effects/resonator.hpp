#pragma once

#include "knf/dsp/effects/modal_bridge.hpp"
#include "knf/patch/module.hpp"

#include <optional>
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
  resonator_tuning companion(const control_values&) const noexcept;
  resonance mode(const mode_shape&, unsigned index) const noexcept;
};

struct modal_energy {
  mode_values a{}, b{};
};

struct resonator_state {
  static constexpr unsigned listen_a = limits::modes + 1, listen_b = listen_a + 1;
  double tail_ms{};

  void measure(modal_energy&) const noexcept;

  void run(
      module_view model,
      double key,
      double rate,
      std::span<float> audio,
      unsigned outlet = 0,
      std::span<float> monitor = {}
  ) noexcept;

private:
  struct body {
    mode_values real{}, imaginary{}, input{};
    modal_motion motion;
    modal_joint joint;

    double tune(
        const resonator_tuning&,
        const mode_shape&,
        double rate,
        bool calibrated,
        double felt = 0
    ) noexcept;
    double advance(double sample, double loss, mode_values* monitor = nullptr) noexcept;
  };

  struct settings {
    resonator_tuning first;
    std::optional<resonator_tuning> second{};
    double coupling{}, felt{};

    bool operator==(const settings&) const = default;
  };

  body a, b;
  modal_bridge bridge;
  settings current{};
  mode_shape shape;
  double sample_rate{}, loss{}, aim{-1}, pickup{-1};

  void retune(const settings&, const mode_shape&, double rate) noexcept;
};

} // namespace knf::dsp
