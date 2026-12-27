#pragma once

#include "knf/patch/module.hpp"

#include <complex>

namespace knf::dsp {

double saturate(int type, double x) noexcept;
double mode_level(double weight, unsigned index, double position) noexcept;

double cutoff(const control_values&, double key, double rate) noexcept;
std::complex<double> filter_response(
    module_kind, const control_values&, double frequency, double key, double rate
) noexcept;

struct filter_state {
  double a{}, b{}, c{}, d{};
  double peak{};

  void run(
      module_kind, const control_values&, double key, double rate, std::span<float> audio
  ) noexcept;
};

// at most one previous filter can survive a model change.
struct filter_change {
  filter_state old;
  control_values settings;
  module_kind kind{};
  unsigned elapsed{};

  void apply(std::span<float> before, std::span<float> after, double key, double rate) noexcept;
};

struct resonator_state {
  struct tuning {
    double pitch, geometry, stretch, damping, decay, position;
    mode_levels weights;

    bool operator==(const tuning&) const = default;
  };

  mode_levels real{}, imaginary{}, input{};
  mode_levels x{}, y{};
  tuning current{};

  double excite(double sample) noexcept;
  void retune(const tuning& target, double rate) noexcept;
  void run(module_view model, double key, double rate, std::span<float> audio) noexcept;
};

struct effect_state {
  filter_state filter;
  resonator_state resonator;
  double low{};

  void process(module_view model, double key, double rate, std::span<float> audio) noexcept;
};

} // namespace knf::dsp
