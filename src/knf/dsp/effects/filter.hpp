#pragma once

#include "knf/dsp/effects/diode.hpp"
#include "knf/dsp/effects/edge.hpp"
#include "knf/dsp/effects/ladder.hpp"
#include "knf/dsp/effects/rise.hpp"
#include "knf/dsp/effects/sweep.hpp"
#include "knf/dsp/effects/transistor.hpp"
#include "knf/patch/module.hpp"

#include <complex>
#include <optional>
#include <variant>

namespace knf::dsp {

double cutoff(const control_values&, double key, double rate) noexcept;

struct filter_tuning {
  double cutoff;
  double second{};
  double ring{};
};

filter_tuning filter_pitches(const control_values&, double key, double rate) noexcept;

std::complex<double> filter_response(
    const control_values& m, double frequency, double key, double rate, cutoff_range played = {}
) noexcept;

struct filter_registers {
  struct channel {
    double a{}, b{}, c{}, d{};
  };

  std::array<channel, 2> sides{};
};

struct filter_state {
  std::variant<
      filter_registers,
      ladder_state,
      sweep_state,
      transistor_state,
      diode_state,
      edge_state,
      rise_state>
      circuit;
  filter_peaks peaks;
  std::optional<double> depth;

  void widen() noexcept;

  void run(
      const control_values&,
      double key,
      double rate,
      filter_audio audio,
      bool gated = true,
      std::span<const float> driver = {}
  ) noexcept;
};

// at most one previous filter can survive a model change.
struct filter_change {
  filter_state old;
  control_values settings;
  unsigned elapsed{};

  bool apply(
      filter_audio before,
      filter_audio after,
      double key,
      double rate,
      std::span<const float> driver = {}
  ) noexcept;
};

struct filter_slot {
  filter_state current;
  std::optional<filter_change> fading;

  void process(
      module_view,
      double key,
      double rate,
      filter_audio audio,
      bool before_amp,
      std::span<const float> driver
  ) noexcept;
};

} // namespace knf::dsp
