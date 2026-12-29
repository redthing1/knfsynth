#pragma once

#include "knf/player/repeat.hpp"

namespace knf::player {
// a wrap seals the preceding pass and starts the next at the same sample.
enum class cycle_phase { cancel = 0, start = 1, finish = 2, wrap = 3 };

struct gate_stamp {
  frame sample;
  double beat;
  unsigned id;
};

struct note_listener {
  virtual void struck(const note&, node_id) noexcept {}

  virtual void generated(const key_state&, gate_stamp, repeat_position) noexcept {}

  virtual void ended(node_id, gate_stamp) noexcept {}

  virtual void cycle(node_id, frame, double, cycle_phase) noexcept {}

  virtual void interrupted() noexcept {}

  virtual ~note_listener() = default;
};

// a short sound can die before its gate, and a delay can outlive it. observe
// the musical events independently of the lifetime of any audio slot.
class gates {
  struct open_gate {
    node_id rule;
    node_id parent;
    pad_stroke input;
    frame until;
    bool automatic;
    unsigned id;
  };

  note_listener* sink;
  std::array<open_gate, limits::events> open{};
  unsigned count{}, serial{};
  double elapsed{};

  template <class Predicate> void close(frame now, Predicate matches) noexcept {
    unsigned keep = 0;
    for (unsigned i = 0; i < count; ++i) {
      const auto& note = open[i];
      if (matches(note)) {
        sink->ended(note.rule, {now, elapsed, note.id});
      } else {
        open[keep++] = note;
      }
    }
    count = keep;
  }

public:
  explicit gates(note_listener* listener) noexcept : sink(listener) {}

  void start(const key_state&, frame now, repeat_position) noexcept;
  void cycle(node_id rule, frame now, cycle_phase) noexcept;
  void release(node_id rule, frame now, std::optional<pad_stroke> input) noexcept;
  void expire(std::span<const key_state> keys, frame now) noexcept;
  void stop(frame now) noexcept;

  // integrate tempo across block and loop boundaries. project position
  // can jump while a performed note keeps sounding.
  void advance(double beats) noexcept {
    elapsed += beats;
  }
};
} // namespace knf::player
