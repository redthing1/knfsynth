#pragma once

#include "knf/dsp/effects/dynamics.hpp"
#include "knf/dsp/effects/state_variable.hpp"
#include "knf/dsp/effects/stereo.hpp"

namespace knf::dsp {

class imprint {
  struct channel {
    state_variable_memory first, second, tone;
    double detect(const state_variable_stage&, double width, double x) noexcept;
  };

  struct band {
    channel left, right;
    state_variable_stage filter{0, 1};
    double g{}, width{}, power{};
    double root = 1, delta{};

    void sample(sample_pair, double attack, double release) noexcept;
    void apply(sample_pair&) noexcept;
  };

  std::array<band, std::size(imprint_bands)> bands;
  unsigned count{}, interval{}, remaining{};
  double sample_rate{}, level{}, level_delta{}, mix{-1};

  double attack{}, release{};

  void prepare(double rate, double decay) noexcept;
  double measure() noexcept;
  void update(const control_values&, bool external) noexcept;

public:
  imprint_meter meter;
  void analyse(std::span<const float> samples, double rate, double decay) noexcept;
  void run(
      const control_values&,
      double rate,
      stereo_block,
      const stereo* sidechain = nullptr,
      bool listen = false,
      unsigned offset = 0
  ) noexcept;
};

} // namespace knf::dsp
