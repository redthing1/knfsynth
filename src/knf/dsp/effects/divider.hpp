#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/effects/cycle_gate.hpp"
#include "knf/dsp/effects/phaser.hpp"
#include "knf/dsp/follower.hpp"

#include <complex>
#include <span>

namespace knf::dsp {

class divider {
  using buffers = std::span<sample_block* const>;
  std::array<double, 2> low{};
  follower envelope;
  cycle_gate cycles;
  std::array<phase_chain<phaser_bank::stripes>, 2> stripes;
  double cutoff{}, amount{};
  using weights = std::array<double, unsigned(port(module_kind::parallel, "type")->maximum)>;
  weights blend{};
  bool ready{};

public:
  void widen() noexcept {
    low[1] = low[0];
    stripes[1] = stripes[0];
  }

  // All branches read the same division, even when only one is audible.
  bool render(
      const control_values&,
      double rate,
      unsigned frames,
      buffers input,
      buffers first,
      buffers second
  ) noexcept;

  static std::complex<double> response(double cut, double frequency, double rate) noexcept;
};

// Each branch only needs to remember how much of each stream it hears.
class branch_input {
  using buffers = std::span<sample_block* const>;
  using weights = std::array<double, 3>;
  weights blend{};
  bool ready{};

public:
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
