#pragma once

#include "knf/player/inserts.hpp"
#include "knf/player/voices.hpp"

namespace knf::player {

struct render_time {
  double rate;
  frame now;
  unsigned frames;
  frame first, until;
  double beat{}, song_seconds{}, bpm{};

  double midpoint() const noexcept {
    return first + (until - first) * .5;
  }
};

// one reading of channel controls and transport clocks serves the entire chord.
class motion {
  struct reading {
    double value{}, phase{};
    bool per_note{};
  };

  std::array<reading, limits::modulators> sampled;
  unsigned count{};
  double pressure{};

public:
  void sample(const program&, render_time, double pressure) noexcept;
  void apply(voice&, const program&, render_time, double pitch) const noexcept;
  void apply(modulation_frame& tail, const modulation_plan&) const noexcept;

  bool drives_last(const target& destination) const noexcept {
    return destination.follows_last([this](unsigned slot) {
      if (slot < input_count) {
        return ids::inputs[slot] == ids::key;
      }
      return slot < input_count + count && sampled[slot - input_count].per_note;
    });
  }
};

enum class activity { ended, controls, waiting, sounding };

struct note_input {
  const voice& note;
  double pitch, velocity;
};

struct group_level {
  unsigned slot;
  double from, to;

  double gain(double travel) const noexcept {
    return std::clamp(to, from - travel, from + travel);
  }
};

struct part_audio {
  enum class probe { none, tap, send, group };

  dsp::source_mix left, right;
  bool stereo = false;
  double level, pan, send_gain;
  std::array<group_level, limits::bus> outputs;
  unsigned count{};
  double slew{};
  probe capture;
  group_level tapped;

  // keep the choice of channel layout outside the sample loops.
  void with_layout(auto run) const noexcept {
    if (stereo) {
      run.template operator()<true>();
    } else {
      run.template operator()<false>();
    }
  }

  void apply_envelope(
      const control_values&, render_time, unsigned skip, double age, double gate, bool tapped
  ) noexcept;
};

// each renderer owns its intermediate buffers. the caller owns the result.
class renderer {
  std::array<dsp::source_input, limits::chain> links;
  dsp::source_output buffer;
  control_values amplitude, current;
  insert_renderer<1> mono;
  insert_renderer<2> stereo;

  bool generate(
      path&, const voice&, const part_clock&, const monitor&, dsp::render_slice, part_audio&
  ) noexcept;

public:
  activity render(path&, const note_input&, render_time, const monitor&, part_audio&) noexcept;
};

} // namespace knf::player
