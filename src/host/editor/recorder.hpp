#pragma once

#include "knf/patch/catalog.hpp"

#include <atomic>
#include <cstdint>
#include <memory>
#include <span>
#include <vector>

namespace knf::player {
class instrument;
}

namespace knf::host::editor {
// A take belongs to a window, independent of the patch and meter frames.
// Only the audio thread writes the samples, once in order. A slow window
// can read the published prefix over several polls without losing a block.
class recorder {
  struct position {
    uint32_t generation, frames;
  };

  static_assert(std::atomic<position>::is_always_lock_free);

  struct request {
    uint32_t generation, source;
  };

  static_assert(std::atomic<request>::is_always_lock_free);
  std::atomic<request> pickup{};
  std::atomic<position> armed{};
  std::atomic<position> published{};
  std::unique_ptr<float[]> samples;
  position writing{};
  unsigned generation{}, ticket{}, sent{}, limit{};

  // A reader on the window thread can ask for the recent output even
  // after the host has stopped making audio callbacks.
  static_assert(std::atomic_ref<float>::is_always_lock_free);

  struct format {
    uint32_t generation, rate;
  };

  static_assert(std::atomic<format>::is_always_lock_free);
  std::unique_ptr<float[]> history;
  std::atomic<format> window{};
  std::atomic<position> head{};
  std::atomic<unsigned> earliest{};
  position cursor{};
  std::vector<float> snapshot;
  bool recent{};

  void remember(
      unsigned rate, std::span<const float>, std::span<const float>, unsigned
  ) noexcept;
  void recall(unsigned rate);

public:
  struct chunk {
    unsigned id;
    std::span<const float> frames;
    bool done;
  };

  void watch(unsigned rate);
  void start(unsigned id, unsigned rate, bool past, unsigned source = 0);
  void append(
      unsigned rate,
      std::span<const float> left,
      std::span<const float> right,
      unsigned recent_frames = UINT32_MAX,
      const player::instrument* synth = nullptr
  ) noexcept;
  chunk read() noexcept;

  void stop() noexcept {
    armed.store({}, std::memory_order_release);
    pickup.store({}, std::memory_order_release);
  }

  void cancel() noexcept {
    stop();
    ticket = 0;
  }
};
} // namespace knf::host::editor
