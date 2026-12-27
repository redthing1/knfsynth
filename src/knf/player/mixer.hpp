#pragma once

#include "knf/dsp/effects/delay.hpp"
#include "knf/dsp/signal.hpp"
#include "knf/player/program.hpp"

namespace knf::player {

struct stereo_mix {
  dsp::stereo dry, send, wet;
  dsp::delay echo;

  explicit stereo_mix(double rate) : echo(rate) {}

  void clear(unsigned frames) noexcept;
};

struct contribution {
  double sample, send, probe;
};

struct monitor {
  node_id probe{};
  bool upper{};
  node_id solo{};
};

// solo runs a second copy of the shared effects only. the original mix keeps
// its delay, feedback and filter histories while the player listens elsewhere.
class mixer {
  const double rate;
  stereo_mix full, isolated;
  dsp::stereo tap;
  control_values current;

  node_id selected{};
  double solo_gain{}, probe_gain{}, volume{};
  bool pressed{};
  monitor audition;

  void process_bus(
      std::span<insert>, const shared_controls&, const target& echo, unsigned frames
  ) noexcept;

public:
  double peak{};

  explicit mixer(double rate) : rate(rate), full(rate), isolated(rate) {}

  void reset(std::span<insert>) noexcept;
  void solo(node_id, std::span<insert>) noexcept;
  void listen(node_id, bool upper, bool immediate = false) noexcept;

  const monitor& listening() const noexcept {
    return audition;
  }

  void begin(unsigned frames) noexcept;

  void sum(const part& layer, double pan, unsigned frames, const auto& read) noexcept {
    const double left = signal::sine((100 - pan) * .00125);
    const double right = signal::sine((100 + pan) * .00125);
    const bool include = selected && (selected == layer.pad || selected == layer.settings.id);

    for (unsigned i = 0; i < frames; ++i) {
      const auto [dry, wet, probe] = read(i);
      full.dry.add(i, dry, left, right);
      full.send.add(i, wet, left, right);
      if (include) {
        isolated.dry.add(i, dry, left, right);
        isolated.send.add(i, wet, left, right);
      }
      if (audition.probe) {
        tap.add(i, probe, left, right);
      }
    }
  }

  void finish(
      std::span<insert>,
      const shared_controls&,
      const target& echo,
      const target& output,
      std::span<float> left,
      std::span<float> right
  ) noexcept;
};

} // namespace knf::player
