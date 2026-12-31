#pragma once

#include "knf/dsp/effects/cascade.hpp"
#include "knf/dsp/effects/diode.hpp"
#include "knf/dsp/effects/edge.hpp"
#include "knf/dsp/effects/junction.hpp"
#include "knf/dsp/effects/ladder.hpp"
#include "knf/dsp/effects/rise.hpp"
#include "knf/dsp/effects/svf.hpp"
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
  double dip{};
};

filter_tuning filter_pitches(const control_values&, double key, double rate) noexcept;

double ladder_tap_at(const control_values&, double key, double rate, double hz) noexcept;

std::complex<double> filter_response(
    const control_values& m,
    double frequency,
    double key,
    double rate,
    cutoff_range played = {},
    bool driven = false
) noexcept;

struct filter_state {
  std::variant<
      svf_state,
      ladder_state,
      sweep_state,
      transistor_state,
      cascade_state,
      diode_state,
      edge_state,
      junction_state,
      rise_state>
      circuit;
  filter_peaks peaks;
  cutoff_state tuning;

  void widen() noexcept;

  void run(
      const control_values&,
      double key,
      double rate,
      filter_audio audio,
      bool gated = true,
      std::span<const float> driver = {},
      const filter_state* previous = nullptr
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

struct filter_meter {
  filter_peaks peaks;
  wet_meter levels;
};

struct filter_slot {
  filter_state current;
  wet_meter levels;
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
