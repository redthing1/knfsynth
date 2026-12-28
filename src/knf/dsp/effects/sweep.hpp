#pragma once

#include "knf/patch/catalog.hpp"

#include <array>
#include <complex>
#include <span>

namespace knf::dsp {

class sweep_state {
  std::array<double, 4> up{}, down{};
  double band{}, low{}, power{};
  unsigned quiet{};

public:
  static constexpr double tail_ms = 64;

  // a note can ring until its amp closes. on a shared bus, pass the
  // sample rate to release the oscillator after the last input dies away.
  void run(
      const control_values&,
      double cutoff,
      std::span<float> audio,
      double& peak,
      double idle_rate = 0
  ) noexcept;
};

std::complex<double> sweep_response(
    const control_values&, double frequency, double cutoff
) noexcept;

} // namespace knf::dsp
