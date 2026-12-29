#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/channels.hpp"
#include "knf/dsp/effects/feedback.hpp"
#include "knf/patch/module.hpp"

#include <algorithm>

namespace knf::dsp {

struct drive_state;
struct input_range;
struct filter_peaks;
struct filter_slot;
struct resonator_state;
struct modal_energy;
class chorus;
class compressor;
class equalizer;
struct compression_meter;
struct lift_meter;
class lift;
class delay;
class room;
class shifter;
class pitch_shift;
class string_state;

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
  double bpm{};
  const dsp::stereo* sidechain{};
  unsigned sidechain_offset{};
  feedback_path* feedback{};

  std::span<float> samples(unsigned channel) const noexcept {
    return {audio[channel]->data(), frames};
  }

  stereo_block stereo() const noexcept {
    stereo_block result{samples(0), samples(1)};
    if (probe.outlet) {
      result.tap = {probe.channel(0, frames), probe.channel(1, frames)};
    }
    return result;
  }
};

class effect {
  template <typename Model> using pair = std::array<Model, 2>;

  channels<
      pair<drive_state>,
      pair<equalizer>,
      filter_slot,
      pair<resonator_state>,
      pair<return_gain>,
      string_state,
      chorus,
      compressor,
      lift,
      delay,
      shifter,
      pitch_shift,
      room>
      states;

public:
  effect();
  ~effect();
  effect(effect&&) noexcept;
  effect& operator=(effect&&) noexcept;

  void prepare(module_kind, unsigned count);
  unsigned size() const noexcept;
  void reset(unsigned slot) noexcept;
  void widen(unsigned slot) noexcept;
  void inherit(unsigned slot, effect& prior) noexcept;
  void change_filter(unsigned slot, const effect& prior, module_view previous) noexcept;
  void process(
      unsigned slot, module_view, double key, double rate, const effect_block&
  ) noexcept;
  input_range take_drive(unsigned slot) noexcept;
  compression_meter take_compression(unsigned slot) noexcept;
  lift_meter take_lift(unsigned slot) noexcept;
  double control_output(unsigned slot) const noexcept;
  return_peaks take_return(unsigned slot) noexcept;
  filter_peaks take_filter(unsigned slot) noexcept;
  modal_energy ringing(unsigned slot) const noexcept;
  double ringing_decay(unsigned slot, module_kind kind) const noexcept;
  double chorus_phase(unsigned slot) const noexcept;
};

} // namespace knf::dsp
