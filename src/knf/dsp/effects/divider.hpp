#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/effects/cycle_gate.hpp"
#include "knf/dsp/follower.hpp"

#include <complex>
#include <span>

namespace knf::dsp {

class divider {
  using buffers = std::span<sample_block* const>;
  std::array<double, 2> low{};
  follower envelope;
  cycle_gate cycles;
  double cutoff{}, amount{};
  using weights = std::array<double, 4>;
  weights blend{};
  bool ready{};

  void approach(const weights&, double step) noexcept;

public:
  void widen() noexcept {
    low[1] = low[0];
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

  // An individual branch can take either signal or the original input.
  void select(
      unsigned port,
      double rate,
      unsigned frames,
      buffers output,
      buffers input,
      buffers first,
      buffers second
  ) noexcept;

  static std::complex<double> response(double cut, double frequency, double rate) noexcept;
};

} // namespace knf::dsp
