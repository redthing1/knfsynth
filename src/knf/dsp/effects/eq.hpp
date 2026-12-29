#pragma once

#include "knf/dsp/effects/state_variable.hpp"
#include "knf/patch/module.hpp"

#include <array>
#include <complex>
#include <span>

namespace knf::dsp {

// The same coefficients drive the audio and the response shown in the editor.
struct eq_band {
  eq_shape shape{};
  double g{}, damping{}, dry{}, band{}, low{};

  eq_band() = default;
  eq_band(const control_values&, eq_controls, double rate) noexcept;
  void approach(const eq_band&, double speed) noexcept;
  std::complex<double> response(double tangent) const noexcept;
};

class equalizer {
  struct stage {
    eq_band setting;
    state_variable_memory state;
  };

  std::array<stage, std::size(eq_bands)> stages;

public:
  void run(
      const control_values&,
      double rate,
      std::span<float>,
      unsigned outlet = 0,
      std::span<float> tap = {}
  ) noexcept;
};

} // namespace knf::dsp
