#pragma once

#include "knf/dsp/effects/modal_bridge.hpp"
#include "knf/dsp/effects/modal_touch.hpp"
#include "knf/dsp/spectrum.hpp"
#include "knf/patch/module.hpp"

#include <optional>
#include <span>

namespace knf::dsp {

modal_strike strike_for(const control_values&) noexcept;

struct resonance {
  double frequency, decay, loss;

  double duration() const noexcept;
};

struct resonator_tuning {
  double pitch{}, stretch{}, damping{}, decay{};
  surface geometry{};
  modal_touch touch;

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
  static constexpr unsigned last_outlet = listen_b + limits::modes;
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
    mode_values real{}, imaginary{}, input{}, rolloff{}, frequency{};
    modal_motion motion;
    modal_joint joint;

    double tune(
        const resonator_tuning&, const mode_shape&, double rate, bool calibrated
    ) noexcept;
    void excite(const modal_strike&, surface, const mode_shape&, double rate) noexcept;
    double advance(
        double sample, double loss, mode_values* monitor, const modal_motion* weight
    ) noexcept;
  };

  struct settings {
    resonator_tuning first;
    std::optional<resonator_tuning> second{};
    double coupling{};

    bool operator==(const settings&) const = default;
  };

  body a, b;
  modal_bridge bridge;
  settings current{};
  modal_strike mallet;
  mode_shape shape;
  air_clock air;
  mode_values group{};
  double sample_rate{}, loss{}, aim{-1}, pickup{-1};

  void retune(const settings&, const mode_shape&, double rate, const modal_strike&) noexcept;
};

} // namespace knf::dsp
