#pragma once

#include "knf/player/program.hpp"
#include "knf/player/voices.hpp"

namespace knf::player {

struct render_time {
  double rate;
  frame now;
  unsigned frames;
  frame first, until;
  double beat{}, song_seconds{};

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
  void apply(modulation_frame& tail) const noexcept;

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

struct monitor {
  node_id probe{};
  bool upper{};
  node_id solo{};
};

struct note_input {
  const voice& note;
  double pitch, velocity;
};

struct part_audio {
  enum class probe { none, tap, send };

  dsp::sample_block dry, send, tap;
  double level, pan, send_gain;
  probe capture;

  void apply_envelope(
      const control_values&, render_time, unsigned skip, double age, double gate, bool tapped
  ) noexcept;
};

// each renderer owns its intermediate buffers. the caller owns the result.
class renderer {
  std::array<dsp::source_input, limits::chain> links;
  dsp::source_output buffer;
  control_values amplitude, current;

  bool generate(
      path&, const voice&, const envelope_time&, const monitor&, dsp::render_slice, part_audio&
  ) noexcept;

public:
  activity render(path&, const note_input&, render_time, const monitor&, part_audio&) noexcept;
};

} // namespace knf::player
