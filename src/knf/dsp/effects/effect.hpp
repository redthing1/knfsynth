#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/channels.hpp"
#include "knf/dsp/effects/feedback.hpp"
#include "knf/dsp/effects/phaser.hpp"
#include "knf/patch/module.hpp"

#include <algorithm>
#include <optional>

namespace knf::dsp {

struct drive_state;
template <class Input> struct return_path;
class branch_route;
class divider;
struct input_range;
struct filter_peaks;
struct filter_meter;
struct filter_slot;
class cutoff_sweeps;
struct resonator_state;
struct modal_energy;
class chorus;
class diffuser;
class convolver;
class compressor;
class imprint;
struct imprint_meter;
class equalizer;
struct compression_meter;
struct lift_meter;
class lift;
class delay;
class trails;
class room;
class shifter;
class pitch_shift;
class snare_state;
struct snare_meter;
class string_state;
class comb_state;
class mesh_state;

struct return_peaks {
  double input{}, output{};

  void include(double incoming, double outgoing) noexcept {
    input = std::max(input, incoming);
    output = std::max(output, outgoing);
  }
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
  cutoff_sweeps* sweeps{};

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
      pair<phaser>,
      filter_slot,
      pair<resonator_state>,
      return_path<divider>,
      return_path<branch_route>,
      snare_state,
      string_state,
      comb_state,
      mesh_state,
      chorus,
      diffuser,
      convolver,
      compressor,
      imprint,
      lift,
      delay,
      trails,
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
  void freeze(module_kind, bool down) noexcept;
  std::optional<std::array<unsigned, 2>> held_loop(unsigned slot, module_kind) const noexcept;
  void widen(unsigned slot) noexcept;
  void inherit(unsigned slot, effect& prior) noexcept;
  void follow_filter(unsigned slot, const effect& prior) noexcept;
  void change_filter(unsigned slot, const effect& prior, module_view previous) noexcept;
  void process(
      unsigned slot, module_view, double key, double rate, const effect_block&
  ) noexcept;
  input_range take_drive(unsigned slot) noexcept;
  compression_meter take_compression(unsigned slot) noexcept;
  const imprint_meter& tone(unsigned slot) const noexcept;
  lift_meter take_lift(unsigned slot) noexcept;
  trail_meter take_trails(unsigned slot) noexcept;
  snare_meter take_snare(unsigned slot) noexcept;
  tap_meter take_taps(unsigned slot) noexcept;
  double control_output(unsigned slot) const noexcept;
  return_peaks take_return(unsigned slot) noexcept;
  divider& split(unsigned slot) noexcept;
  branch_route& branch(unsigned slot) noexcept;
  filter_meter take_filter(unsigned slot) noexcept;
  modal_energy ringing(unsigned slot) const noexcept;
  double ringing_decay(unsigned slot, module_kind kind) const noexcept;
  double chorus_phase(unsigned slot) const noexcept;
};

} // namespace knf::dsp
