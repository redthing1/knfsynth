#pragma once

#include "knf/player/voices.hpp"

namespace knf::player {

// duration in beats between consecutive, individually shifted step edges.
double repeat_interval(const control_values&, frame step, int here, int next) noexcept;

struct repeat_position {
  int step{-1}, accent{-1};
  double value{};
};

struct beat_action {
  bool release{}, hit{}, first_step{};
};

// distance to each edge is in beats. a tempo change during a gate moves its
// end, and a new render block never restarts the figure.
class repeat_cycle {
  bool started{};
  int pending_offset{};
  frame index{};
  double remaining{}, correction{}, duration{};
  std::optional<unsigned> gate;
  repeat_position visible;

  void start(const module_spec&, beat_span, repeat_start) noexcept;
  double adjustment(const control_values&, int offset) const noexcept;
  double next_event() const noexcept;

public:
  void seek(const module_spec&, beat_span) noexcept;
  beat_action tick(const module_spec&, beat_span, bool gates = true) noexcept;
  void follow(const module_spec&, beat_span, unsigned frames) noexcept;
  unsigned available(beat_span, unsigned frames) const noexcept;
  void advance(double beats) noexcept;
  bool wrap_due(const module_spec&, beat_span) const noexcept;

  const repeat_position& position() const noexcept {
    return visible;
  }

  frame current() const noexcept {
    return index - 1;
  }
};

class repeat_rule {
  struct destination {
    pad_stroke input;
    bool enabled;

    bool operator==(const destination&) const = default;
  };

  std::vector<destination> bindings;
  bool routed{};
  const destination* find(pad_stroke) const noexcept;

public:
  const module_spec& settings;
  repeat_cycle cycle;
  bool pass_open{};

  repeat_rule(const module_spec&, const patch&);

  std::span<const destination> targets() const noexcept {
    return bindings;
  }

  bool refresh(node_id pad, std::span<const part>) noexcept;
  bool accepts(pad_stroke) const noexcept;
  bool follows(std::span<const key_state>) const noexcept;

  bool reserves(const note&) const noexcept;

  bool uses_midi() const noexcept {
    return settings.base.channel() && settings.base.playback();
  }

  bool plays_notes() const noexcept {
    return !bindings.empty() && !uses_midi();
  }

  bool drives_sound() const noexcept {
    return settings.base.on() && (plays_notes() || routed);
  }

  // the caller owns a fixed buffer so selecting a chord never allocates.
  unsigned select(std::span<const key_state>, std::span<key_state>) const noexcept;
};
} // namespace knf::player
