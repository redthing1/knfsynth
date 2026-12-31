#pragma once

#include "host/monitor.hpp"
#include "knf/math/spectrum.hpp"

#include <atomic>
#include <optional>

namespace knf::host::editor {
struct frame {
  std::span<const double> status;
  std::span<const double> strikes;
  std::span<const float> scope;
  player::insert_range observed;
  std::span<const float> signals;
};

// one completed frame can wait for the window. a slow window never blocks
// the player or builds up a backlog of old positions.
class feedback {
  std::atomic<node_id> focus{};
  std::atomic<player::insert_range> observed{};
  std::atomic<bool> watching{}, ready{};
  monitor meters;
  strike_packet hits{};
  std::array<float, 1024> recent{}, scope{};
  std::array<float, 4 * spectrum::max_frames> signals;
  unsigned position{};
  frame display{};

public:
  player::note_listener* listener() noexcept {
    return &meters;
  }

  void watch(bool visible) noexcept {
    watching.store(visible, std::memory_order_release);
  }

  void select(node_id pad, player::insert_range range = {}) noexcept {
    observed.store(range, std::memory_order_relaxed);
    focus.store(pad, std::memory_order_relaxed);
  }

  void capture(
      player::instrument&,
      double rate,
      std::span<const float> left,
      std::span<const float> right
  ) noexcept;

  // consume on the main thread. release before the next read.
  std::optional<frame> read() const noexcept;

  void release() noexcept {
    ready.store(false, std::memory_order_release);
  }
};
} // namespace knf::host::editor
