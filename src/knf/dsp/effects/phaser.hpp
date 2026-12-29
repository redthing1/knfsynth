#pragma once

#include "knf/dsp/signal.hpp"
#include "knf/patch/module.hpp"

#include <array>
#include <complex>
#include <span>

namespace knf::dsp {

// One second-order allpass turns through a full cycle. At half mix this
// contributes one notch. The wet output remains available independently.
struct phaser_bank {
  static constexpr unsigned limit = unsigned(port(module_kind::phaser, "notches")->maximum);

  struct section {
    double tuning{}, focus{};
    bool operator==(const section&) const = default;
  };

  struct response {
    std::complex<double> value;
    double delay_ms;
  };

  std::array<section, limit> sections;
  unsigned count;
  double mix, rate, polarity;

  phaser_bank(const control_values&, double rate) noexcept;
  response at(double hz) const noexcept;
  double crossing(unsigned half_turns) const noexcept;
};

class phaser {
  struct cell {
    phaser_bank::section k, through;
    double outer{}, inner{}, level{};

    void tune(phaser_bank::section) noexcept;
    double step(double) noexcept;
  };

  std::array<cell, phaser_bank::limit> cells;
  unsigned active{};
  double mix{};

public:
  void run(const phaser_bank&, std::span<float>, std::span<float> tap = {}) noexcept;
};

} // namespace knf::dsp
