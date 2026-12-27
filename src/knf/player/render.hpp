#pragma once

#include "knf/player/mixer.hpp"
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
};

enum class activity { ended, waiting, sounding };

// a single set of buffers serves every layer of every note in turn.
class renderer {
  std::array<dsp::source_input, limits::chain> links;
  dsp::source_output buffer;
  dsp::sample_block dry, send, tap;
  control_values amplitude, current;

  bool generate(
      path&, const voice&, const envelope_time&, const monitor&, dsp::render_slice
  ) noexcept;
  void apply_envelope(
      const control_values&, render_time, unsigned skip, double age, double gate, bool capture
  ) noexcept;

public:
  activity render(
      path&, const voice&, const pad*, double pitch, double velocity, render_time, mixer&
  ) noexcept;
};

} // namespace knf::player
