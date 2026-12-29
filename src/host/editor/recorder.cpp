#include "host/editor/recorder.hpp"

#include <algorithm>

namespace knf::host::editor {
void recorder::start(unsigned id, unsigned rate) {
  // Keep the address stable across stops and restarts. The old audio block
  // may still be returning when another take is armed.
  if (!samples) {
    samples = std::make_unique<float[]>(limits::max_rate * limits::recording_seconds);
  }
  sent = 0;
  ticket = id;
  limit = rate * limits::recording_seconds;
  if (++generation == 0) {
    ++generation;
  }
  armed.store({generation, limit}, std::memory_order_release);
}

void recorder::append(std::span<const float> left, std::span<const float> right) noexcept {
  const auto active = armed.load(std::memory_order_acquire);
  if (!active.generation) {
    return;
  }
  if (writing.generation != active.generation) {
    writing = {active.generation, 0};
  }
  const auto n = std::min({size_t(active.frames - writing.frames), left.size(), right.size()});
  for (size_t i = 0; i < n; ++i) {
    samples[writing.frames++] = .5f * (left[i] + right[i]);
  }
  published.store(writing, std::memory_order_release);
}

recorder::chunk recorder::read() noexcept {
  if (!ticket) {
    return {};
  }
  const auto head = published.load(std::memory_order_acquire);
  const auto count = head.generation == generation ? head.frames : 0u;
  const auto n = std::min(count - sent, 16384u);
  const bool done = sent + n == count &&
                    (count == limit || !armed.load(std::memory_order_relaxed).generation);
  if (!n && !done) {
    return {};
  }
  chunk result{ticket, {samples.get() + sent, n}, done};
  sent += n;
  if (done) {
    cancel();
  }
  return result;
}
} // namespace knf::host::editor
