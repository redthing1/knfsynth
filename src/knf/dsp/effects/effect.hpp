#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/channels.hpp"
#include "knf/dsp/effects/chorus.hpp"
#include "knf/dsp/effects/edge.hpp"
#include "knf/dsp/effects/resonator.hpp"
#include "knf/dsp/effects/room.hpp"
#include "knf/dsp/effects/string.hpp"
#include "knf/dsp/effects/sweep.hpp"
#include "knf/dsp/effects/transistor.hpp"
#include "knf/patch/module.hpp"

#include <algorithm>
#include <complex>
#include <optional>
#include <variant>

namespace knf::dsp {

double saturate(int type, double x) noexcept;

double cutoff(const control_values&, double key, double rate) noexcept;
std::complex<double> filter_response(
    const control_values&, double frequency, double key, double rate
) noexcept;

struct filter_registers {
  struct channel {
    double a{}, b{}, c{}, d{};
  };

  std::array<channel, 2> sides{};
};

struct filter_state {
  std::variant<filter_registers, sweep_state, transistor_state, edge_state> circuit;
  filter_peaks peaks;
  std::optional<double> depth;

  void widen() noexcept;

  void run(
      const control_values&,
      double key,
      double rate,
      filter_audio audio,
      bool gated = true,
      std::span<const float> driver = {}
  ) noexcept;
};

// at most one previous filter can survive a model change.
struct filter_change {
  filter_state old;
  control_values settings;
  unsigned elapsed{};

  bool apply(
      filter_audio before,
      filter_audio after,
      double key,
      double rate,
      std::span<const float> driver = {}
  ) noexcept;
};

struct filter_slot {
  filter_state current;
  std::optional<filter_change> fading;

  void process(
      module_view,
      double key,
      double rate,
      filter_audio audio,
      bool before_amp,
      std::span<const float> driver
  ) noexcept;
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

// one slot per note or mix. stereo processors can read both channels at
// once. independent processors share the settings but keep separate tails.
struct effect_probe {
  unsigned outlet{};
  std::span<sample_block* const> tap{};

  std::span<float> channel(unsigned i, unsigned frames) const noexcept {
    return outlet ? std::span<float>(tap[i]->data(), frames) : std::span<float>{};
  }
};

struct effect_block {
  std::span<sample_block* const> audio, source;
  unsigned frames;
  bool measure;
  effect_probe probe{};
  bool before_amp{};
  std::span<const float> driver{};

  std::span<float> samples(unsigned channel) const noexcept {
    return {audio[channel]->data(), frames};
  }
};

class effect {
  struct drive_state {
    double low{};
  };

  template <typename Model> using pair = std::array<Model, 2>;

  channels<
      pair<drive_state>,
      filter_slot,
      pair<resonator_state>,
      pair<return_gain>,
      string_state,
      chorus,
      room>
      states;

public:
  void prepare(module_kind, unsigned count);

  unsigned size() const noexcept {
    return states.size();
  }

  void reset(unsigned slot) noexcept {
    states.reset(slot);
  }

  void widen(unsigned slot) noexcept;

  void inherit(unsigned slot, effect& prior) noexcept {
    states.inherit(slot, prior.states);
  }

  void change_filter(unsigned slot, const effect& prior, module_view previous) noexcept;
  void process(
      unsigned slot, module_view, double key, double rate, const effect_block&
  ) noexcept;
  return_peaks take_return(unsigned slot) noexcept;
  filter_peaks take_filter(unsigned slot) noexcept;
  double ringing_decay(unsigned slot, module_kind kind) const noexcept;
  double chorus_phase(unsigned slot) const noexcept;
};

} // namespace knf::dsp
