#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/effects/cycle_gate.hpp"
#include "knf/dsp/effects/harmonic_split.hpp"
#include "knf/dsp/effects/phaser.hpp"
#include "knf/dsp/effects/stereo.hpp"
#include "knf/dsp/follower.hpp"

#include <complex>
#include <span>

namespace knf::dsp {

class divider {
  using buffers = std::span<sample_block* const>;
  std::array<double, 2> low{};
  follower envelope;
  cycle_gate cycles;
  harmonic_split harmonics;
  std::array<phase_chain<phaser_bank::stripes>, 2> stripes;
  double cutoff{}, amount{};
  using weights = std::array<double, unsigned(port(module_kind::parallel, "type")->maximum)>;
  weights blend{};
  bool ready{};

public:
  void widen() noexcept {
    low[1] = low[0];
    stripes[1] = stripes[0];
    harmonics.widen();
  }

  // All branches read the same division, even when only one is audible.
  bool render(
      const control_values&,
      double key,
      double rate,
      unsigned frames,
      buffers input,
      buffers first,
      buffers second
  ) noexcept;

  static std::complex<double> response(
      const control_values&, double frequency, double rate
  ) noexcept;
};

class branch_route {
  using buffers = std::span<sample_block* const>;
  using weights = std::array<double, 3>;
  weights blend{};
  bool ready{};
  stereo_position image;
  bool placed{};

public:
  void place(const control_values&, double rate, unsigned frames, buffers) noexcept;

  void select(
      unsigned port,
      double rate,
      unsigned frames,
      buffers output,
      buffers input,
      buffers first,
      buffers second
  ) noexcept;
};

} // namespace knf::dsp
