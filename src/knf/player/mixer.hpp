#pragma once

#include "knf/player/listen_band.hpp"
#include "knf/player/render.hpp"
#include "knf/player/voice_sum.hpp"

namespace knf::player {

struct stereo_mix {
  voice_sum dry;
  std::array<voice_sum, limits::bus> inputs;

  bool begin(unsigned frames, unsigned count, unsigned stolen, double rate) noexcept;
  void remember(unsigned index, unsigned end, unsigned count, bool direct) noexcept;
};

// solo runs a second copy of the shared effects only. the original mix keeps
// its delay, feedback and filter histories while the player listens elsewhere.
class mixer {
  // a single tap buffer is shared by all listening points.
  struct handover {
    dsp::sample_pair last{}, from{};
    double position{1};

    void start() noexcept;
    void apply(dsp::stereo&, unsigned frames, double rate) noexcept;
  };

  const double rate;
  stereo_mix full{}, isolated{};
  voice_sum tap{};
  control_values current;
  unsigned input_count{};
  insert_renderer<2> inserts;

  node_id selected{};
  double solo_gain{}, probe_gain{}, volume{};
  bool pressed{}, direct_is_dry{};
  static constexpr unsigned history = limits::max_rate * limits::recent_seconds;
  unsigned heard{};
  monitor audition;
  handover solo_change, tap_change;
  listen_band cursor;

  std::span<const group_level> prepare_outputs(const part_audio&, unsigned frames) noexcept;
  void process_bus(
      std::span<insert>, const shared_controls&, double bpm, unsigned frames
  ) noexcept;

public:
  double peak{};

  insert_history observed;

  explicit mixer(double rate);

  void reset(std::span<insert>) noexcept;
  void move_inputs(std::span<const unsigned> destinations) noexcept;
  void solo(node_id, std::span<insert>) noexcept;
  void listen(
      const module_spec*,
      unsigned outlet,
      bool immediate,
      double hz = 0,
      contact_selection strike = {}
  ) noexcept;

  const monitor& listening() const noexcept {
    return audition;
  }

  // Only an isolated listen limits how far back a take may reach.
  unsigned recent_frames() const noexcept {
    return pressed || audition.solo ? heard : history;
  }

  void begin(unsigned frames, unsigned inputs, unsigned stolen) noexcept;

  double sum(path&, const part_audio&, part_voice, unsigned index, const render_time&) noexcept;

  void finish(
      std::span<insert>,
      const shared_controls&,
      const target& output,
      double bpm,
      std::span<float> left,
      std::span<float> right
  ) noexcept;
};

} // namespace knf::player
