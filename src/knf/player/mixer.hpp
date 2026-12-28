#pragma once

#include "knf/dsp/effects/delay.hpp"
#include "knf/player/render.hpp"

namespace knf::player {

struct stereo_mix {
  dsp::stereo dry, send, wet;
  std::array<dsp::stereo, limits::bus> inputs;
  dsp::delay echo;

  explicit stereo_mix(double rate) : echo(rate) {}

  void clear(unsigned frames, unsigned count) noexcept;
};

// solo runs a second copy of the shared effects only. the original mix keeps
// its delay, feedback and filter histories while the player listens elsewhere.
class mixer {
  const double rate;
  stereo_mix full, isolated;
  dsp::stereo tap;
  control_values current;
  unsigned input_count{};
  insert_renderer<2> inserts;

  node_id selected{};
  double solo_gain{}, probe_gain{}, volume{};
  bool pressed{};
  monitor audition;

  void process_bus(
      std::span<insert>, const shared_controls&, const target& echo, double bpm, unsigned frames
  ) noexcept;

public:
  double peak{};

  explicit mixer(double rate) : rate(rate), full(rate), isolated(rate) {}

  void reset(std::span<insert>) noexcept;
  void solo(node_id, std::span<insert>) noexcept;
  void listen(node_id, unsigned outlet, bool immediate = false) noexcept;

  const monitor& listening() const noexcept {
    return audition;
  }

  void begin(unsigned frames, unsigned inputs) noexcept;

  void sum(path&, const part_audio&, const voice&, const render_time&) noexcept;

  void finish(
      std::span<insert>,
      const shared_controls&,
      const target& echo,
      const target& output,
      double bpm,
      std::span<float> left,
      std::span<float> right
  ) noexcept;
};

} // namespace knf::player
