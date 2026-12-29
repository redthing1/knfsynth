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
  static constexpr unsigned stripes = unsigned(port(module_kind::parallel, "notches")->maximum);
  static_assert(stripes <= limit);

  struct section {
    double tuning{}, focus{};
    bool operator==(const section&) const = default;

    double alpha() const noexcept {
      return (1 - focus) / (1 + focus);
    }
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
  void crossings(std::span<double> frequencies) const noexcept;
};

struct phase_cell {
  phaser_bank::section k, through;
  double outer{}, inner{}, level{};

  void tune(phaser_bank::section) noexcept;
  double step(double) noexcept;
};

template <unsigned Capacity> class phase_chain {
  std::array<phase_cell, Capacity> cells;
  unsigned active{};
  double mix{};

public:
  void run(const phaser_bank&, std::span<float>, std::span<float> tap = {}) noexcept;
};

using phaser = phase_chain<phaser_bank::limit>;

} // namespace knf::dsp
