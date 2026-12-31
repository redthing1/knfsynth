#pragma once

#include "knf/dsp/block.hpp"
#include "knf/patch/catalog.hpp"
#include <algorithm>
#include <array>
#include <cstdint>
#include <span>

namespace knf::dsp {

struct trigger_event {
  std::uint16_t frame, row;
  float strength;
  unsigned number{1};
  float hz{};
};

inline bool plays_hit(unsigned number, unsigned first, unsigned every) noexcept {
  return number >= first && every && (number - first) % every == 0;
}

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
  void number_from(unsigned& total) noexcept {
    for (auto& event : std::span(events).first(count)) {
      event.number = ++total;
    }
  }

  // An excerpt keeps each row's turn in the full stroke.
  void number_by_row(std::span<const unsigned, limits::contacts> numbers) noexcept {
    for (auto& event : std::span(events).first(count)) {
      event.number = numbers[event.row];
    }
  }

  void add(unsigned frame, unsigned row, double strength, double hz = 0) noexcept {
    if (strength <= 0 || row >= limits::contacts || count == events.size()) {
      return;
    }
    unsigned slot = count++;
    while (slot && events[slot - 1].frame > frame) {
      events[slot] = events[slot - 1];
      --slot;
    }
    events[slot] = {std::uint16_t(frame), std::uint16_t(row), float(strength), 1, float(hz)};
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
    return m.kind() == module_kind::contour ? m.seek() : m.trigger();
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
