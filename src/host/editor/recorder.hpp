#pragma once

#include "knf/patch/catalog.hpp"

#include <atomic>
#include <cstdint>
#include <memory>
#include <span>

namespace knf::host::editor {
// A take belongs to a window, independent of the patch and meter frames.
// Only the audio thread writes the samples, once in order. A slow window
// can read the published prefix over several polls without losing a block.
class recorder {
  struct position {
    uint32_t generation{}, frames{};
  };

  static_assert(std::atomic<position>::is_always_lock_free);
  std::atomic<position> armed{};
  std::atomic<position> published{};
  std::unique_ptr<float[]> samples;
  position writing{};
  unsigned generation{}, ticket{}, sent{}, limit{};

public:
  struct chunk {
    unsigned id;
    std::span<const float> frames;
    bool done;
  };

  void start(unsigned id, unsigned rate);
  void append(std::span<const float> left, std::span<const float> right) noexcept;
  chunk read() noexcept;

  void stop() noexcept {
    armed.store({}, std::memory_order_release);
  }

  void cancel() noexcept {
    stop();
    ticket = 0;
  }
};
} // namespace knf::host::editor
