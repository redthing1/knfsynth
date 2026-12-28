#pragma once

#include "knf/dsp/channels.hpp"
#include "knf/dsp/effects/chorus.hpp"
#include "knf/patch/module.hpp"

#include <algorithm>
#include <complex>
#include <optional>

namespace knf::dsp {

double saturate(int type, double x) noexcept;
double mode_level(double weight, unsigned index, double position) noexcept;

double cutoff(const control_values&, double key, double rate) noexcept;
std::complex<double> filter_response(
    const control_values&, double frequency, double key, double rate
) noexcept;

struct filter_state {
  double a{}, b{}, c{}, d{};
  double peak{};

  void run(const control_values&, double key, double rate, std::span<float> audio) noexcept;
};

// at most one previous filter can survive a model change.
struct filter_change {
  filter_state old;
  control_values settings;
  unsigned elapsed{};

  bool apply(std::span<float> before, std::span<float> after, double key, double rate) noexcept;
};

struct filter_channel {
  filter_state current;
  std::optional<filter_change> fading;

  void process(module_view, double key, double rate, std::span<float> audio) noexcept;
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

struct return_peaks {
  double input{}, output{};

  void include(double incoming, double outgoing) noexcept {
    input = std::max(input, incoming);
    output = std::max(output, outgoing);
  }
};

struct return_gain {
  return_peaks peaks;
  double weight = -1;

  void combine(
      const control_values&, double rate, std::span<float>, std::span<const float>, bool measure
  ) noexcept;
};

class effect_channels {
  struct drive_state {
    double low{};
  };

  channels<drive_state, filter_channel, resonator_state, return_gain, chorus_channel> engines;

public:
  void prepare(module_kind, unsigned count);

  unsigned size() const noexcept {
    return engines.size();
  }

  void reset(unsigned channel) noexcept {
    engines.reset(channel);
  }

  void widen(unsigned first) noexcept;

  void inherit(unsigned channel, effect_channels& prior) noexcept {
    engines.inherit(channel, prior.engines);
  }

  void change_filter(
      unsigned channel, const effect_channels& prior, module_view previous
  ) noexcept;
  void process(
      unsigned channel,
      module_view,
      double key,
      double rate,
      std::span<float> audio,
      std::span<const float> other = {},
      bool measure = true
  ) noexcept;
  return_peaks take_return(unsigned channel) noexcept;
  double take_peak(unsigned channel) noexcept;
  double ringing_decay(unsigned channel) const noexcept;
  double chorus_phase(unsigned channel) const noexcept;
};

} // namespace knf::dsp
