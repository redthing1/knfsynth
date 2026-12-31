#pragma once

#include "knf/dsp/block.hpp"
#include "knf/patch/catalog.hpp"
#include <algorithm>
#include <array>
#include <cstdint>
#include <span>

namespace knf::dsp {

struct hit_counts {
  unsigned total{}, right{}, left{};
};

struct trigger_event {
  std::uint16_t frame;
  std::uint8_t row, direction;
  float strength;
  unsigned number{1};
  float hz{};
  unsigned turn{1};

  // Timed hits and Dust have no direction. First and Every count only
  // strokes the player accepts, even if another player hears both ways.
  unsigned index(unsigned strokes) const noexcept {
    if (!direction || !strokes) {
      return number;
    }
    return direction == strokes ? turn : 0;
  }
};

// First locates the start of the cycle. Ordinary division uses just bit zero.
inline bool plays_hit(
    unsigned number, unsigned first, unsigned every, unsigned mask = 1
) noexcept {
  if (!number || number < first || !every || every > limits::contacts) {
    return false;
  }
  return (mask >> ((number - first) % every)) & 1u;
}

// A positive shift delays the accents. The hand keeps counting in its
// own order, even when the shift changes on every strike.
inline unsigned shifted_step(unsigned position, unsigned count, int shift) noexcept {
  const int size = int(count);
  const int index = (int(position % count) - shift) % size;
  return unsigned(index < 0 ? index + size : index);
}

struct hit_pattern {
  std::uint8_t first{}, every{}, direction{};
  static_assert(limits::contacts <= 16);
  std::uint16_t mask{1};

  hit_pattern() = default;

  explicit hit_pattern(const control_values& m) noexcept
      : first(std::uint8_t(m.first() + .5)), every(std::uint8_t(m.every() + .5)),
        direction(std::uint8_t(m.direction())), mask(std::uint16_t(m.hit_mask())) {}

  bool operator()(const trigger_event& hit) const noexcept {
    return plays_hit(hit.index(direction), first, every, mask);
  }
};

// one voice, one render slice. keep simultaneous events distinct and stable
// even when the player draws the rows out of time order.
class trigger_events {
  // A drawing can launch every row at once. A stream can strike once per frame.
  std::array<trigger_event, std::max(quantum, unsigned(limits::contacts))> events;
  unsigned count{};

public:
  void clear() noexcept {
    count = 0;
  }

  // Count once at the source, after the slice is in time order. A player
  // that joins halfway through a roll stays in step with the others.
  void number_from(hit_counts& counts) noexcept {
    for (auto& event : std::span(events).first(count)) {
      event.number = ++counts.total;
      if (event.direction) {
        event.turn = event.direction == 1 ? ++counts.right : ++counts.left;
      }
    }
  }

  // An excerpt keeps each row's turn in the full stroke.
  void number_by_row(std::span<const unsigned, limits::contacts> numbers) noexcept {
    for (auto& event : std::span(events).first(count)) {
      event.number = numbers[event.row];
    }
  }

  // Filter after numbering. A lone second strike still reaches a player
  // set to take every other hit starting at two.
  void isolate(unsigned mask) noexcept {
    unsigned kept = 0;
    for (const auto& event : std::span(events).first(count)) {
      if (mask & (1u << event.row)) {
        events[kept++] = event;
      }
    }
    count = kept;
  }

  void add(
      unsigned frame, unsigned row, double strength, double hz = 0, std::uint8_t direction = 0
  ) noexcept {
    if (strength <= 0 || row >= limits::contacts || count == events.size()) {
      return;
    }
    unsigned slot = count++;
    while (slot && events[slot - 1].frame > frame) {
      events[slot] = events[slot - 1];
      --slot;
    }
    events[slot] = {
        std::uint16_t(frame), std::uint8_t(row), direction, float(strength), 1, float(hz)
    };
  }

  std::span<const trigger_event> read() const noexcept {
    return std::span(events).first(count);
  }
};

struct trigger {
  struct meter {
    double peak{};
    bool fired{};

    void observe(double strength, bool hit) noexcept {
      peak = std::max(peak, strength);
      fired |= hit;
    }

    void observe(const control_values& m, bool hit) noexcept {
      observe(input(m) * .01, hit);
    }
  };

  std::int64_t fired{-1};
  bool armed{true};

  static double input(const control_values& m) noexcept {
    return m[trigger_port(m.kind())];
  }

  bool crosses(const control_values& m, std::int64_t frame, double rate) noexcept {
    const double level = input(m);
    if (level < .8 * m.threshold()) {
      armed = true;
    }
    if (!armed || level < m.threshold()) {
      return false;
    }
    // Consume an edge during the gap, even when it stays high past the end.
    armed = false;
    if (fired >= 0 && frame - fired < m.gap() * .001 * rate) {
      return false;
    }
    fired = frame;
    return true;
  }
};
} // namespace knf::dsp
