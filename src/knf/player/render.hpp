#pragma once

#include "knf/player/inserts.hpp"
#include "knf/player/voices.hpp"

namespace knf::player {

// one reading of channel controls and transport clocks serves the entire chord.
class motion {
  using mask = std::bitset<limits::modulators>;

  struct reading {
    double value{}, phase{};
    bool per_note{}, macro{}, pressure_map{};

    bool local(bool finger) const noexcept {
      return per_note || (pressure_map && finger);
    }
  };

  std::array<reading, limits::modulators> sampled;
  unsigned count{};
  channel_controls live;
  expression_ramp wheel, aftertouch;
  double wheel_offset{}, pressure_offset{};
  bool has_memory{};
  mask keyed, touch, per_part, per_member;

  bool transform(
      const target&, unsigned, modulation_frame&, mask&, bool finger, const render_time&
  ) noexcept;
  void expression(
      modulation_frame&, std::optional<double> finger, double correction = 0
  ) const noexcept;

public:
  std::array<dsp::trigger::meter, limits::modulators> triggers{};
  motion_history shared;
  lfo_history running;
  void panic() noexcept;
  void sample(const program&, const render_time&, channel_controls) noexcept;
  void apply(voice&, const program&, const render_time&, double pitch) noexcept;
  void apply(
      modulation_frame& tail,
      const modulation_plan&,
      std::optional<double> pressure,
      const render_time&
  ) noexcept;

  bool per_note(unsigned slot) const noexcept {
    return slot < count && sampled[slot].per_note;
  }

  bool drives_last(const target& destination) const noexcept {
    return destination.follows_last([this](unsigned slot) {
      if (slot < input_count) {
        return ids::inputs[slot] == ids::key || ids::inputs[slot] == ids::damp;
      }
      return per_note(slot - input_count);
    });
  }
};

enum class activity { ended, controls, waiting, sounding };

struct note_input {
  part_voice member;
  double pitch, velocity;
  motion_history& movements;
  std::span<const double> glide;
};

struct group_level {
  unsigned slot;
  node_id wire;
  double from, to;

  double gain(double travel) const noexcept {
    return std::clamp(to, from - travel, from + travel);
  }
};

struct velocity_gain {
  double target{1.};
  unsigned moving{};
  std::array<double, dsp::quantum> samples;

  void set(velocity_ramp&, double gain, const render_time&) noexcept;

  double operator()(unsigned i) const noexcept {
    return i < moving ? samples[i] : target;
  }
};

// half-open span of samples that the sources produce inside a host block.
struct source_window {
  unsigned skip, stop;
  unsigned remaining{};

  void silence_outside(dsp::sample_block& block, unsigned frames) const noexcept {
    std::fill_n(block.begin(), skip, 0.f);
    std::fill(block.begin() + stop, block.begin() + frames, 0.f);
  }
};

struct part_audio {
  enum class probe { none, tap, part };

  dsp::source_mix left, right;
  std::array<dsp::stereo, limits::bus> copied;
  std::array<group_level, limits::bus> sends;
  unsigned copy_count{};
  bool stereo = false;
  double level, pan;
  velocity_gain amp_touch, output_touch;
  std::array<group_level, limits::bus> outputs;
  unsigned count{};
  double slew{};
  probe capture;

  auto copies() noexcept {
    return std::span(copied).first(copy_count);
  }

  // keep the choice of channel layout outside the sample loops.
  void with_layout(auto run) const noexcept {
    if (stereo) {
      run.template operator()<true>();
    } else {
      run.template operator()<false>();
    }
  }

  void apply_envelope(
      const control_values&,
      const render_time&,
      source_window,
      frame elapsed,
      double gate,
      double& next_amp,
      double tap_gain
  ) noexcept;
};

// each renderer owns its intermediate buffers. the caller owns the result.
class renderer {
  std::array<dsp::source_input, limits::chain> links;
  std::array<dsp::sync_clock, limits::chain> clocks;
  std::array<dsp::trigger_events, limits::chain> triggers;
  std::array<dsp::sample_block, limits::chain> taps;
  std::array<control_values, limits::chain> adjustments;
  std::array<source_parameters, limits::chain> settings;
  dsp::source_output buffer;
  std::array<dsp::stereo, limits::chain> lanes;
  control_values amplitude, current;
  insert_renderer<1> mono;
  insert_renderer<2> stereo;

  bool generate(
      path&,
      const note_input&,
      const part_clock&,
      const monitor&,
      dsp::render_slice,
      unsigned offset,
      double pitch,
      part_audio&
  ) noexcept;

public:
  activity render(
      path&, const note_input&, const render_time&, const monitor&, part_audio&
  ) noexcept;
};

} // namespace knf::player
