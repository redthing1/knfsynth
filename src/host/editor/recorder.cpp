#include "host/editor/recorder.hpp"
#include "knf/player/instrument.hpp"

#include <algorithm>

namespace knf::host::editor {
namespace {
// Leave a second of slack for a window to copy the last finished block.
constexpr unsigned capacity(unsigned rate) {
  return rate * (limits::recent_seconds + 1);
}
} // namespace

void recorder::watch(unsigned rate) {
  if (rate < limits::min_rate || rate > limits::max_rate) {
    rate = 0;
  }
  const auto seen = window.load(std::memory_order_relaxed);
  if (rate == seen.rate) {
    return;
  }
  if (rate && !history) {
    history = std::make_unique_for_overwrite<float[]>(capacity(limits::max_rate));
  }
  window.store({seen.generation + 1, rate}, std::memory_order_release);
}

void recorder::remember(
    unsigned rate,
    std::span<const float> left,
    std::span<const float> right,
    unsigned recent_frames
) noexcept {
  const auto active = window.load(std::memory_order_acquire);
  if (!active.rate || active.rate != rate) {
    return;
  }
  if (cursor.generation != active.generation) {
    cursor = {active.generation, 0};
  }
  const auto size = capacity(rate);
  auto index = cursor.frames % size;
  const auto count = std::min(left.size(), right.size());
  for (size_t i = 0; i < count; ++i) {
    std::atomic_ref(history[index])
        .store(.5f * (left[i] + right[i]), std::memory_order_relaxed);
    if (++index == size) {
      index = 0;
    }
  }
  // Keep lap counts so a window suspended during a copy can detect
  // an overrun. After several hours fold back to one full lap.
  cursor.frames += count;
  if (cursor.frames > UINT32_MAX - size) {
    cursor.frames = size + index;
  }
  earliest.store(
      cursor.frames - std::min(cursor.frames, recent_frames), std::memory_order_relaxed
  );
  head.store(cursor, std::memory_order_release);
}

void recorder::recall(unsigned rate) {
  snapshot.clear();
  const auto active = window.load(std::memory_order_relaxed);
  const auto end = head.load(std::memory_order_acquire);
  if (!rate || active.rate != rate || active.generation != end.generation) {
    return;
  }
  const auto size = capacity(rate);
  const auto start = std::min(end.frames, earliest.load(std::memory_order_relaxed));
  const auto count = std::min(end.frames - start, rate * limits::recent_seconds);
  snapshot.resize(count);
  auto index = (end.frames - count) % size;
  for (auto& sample : snapshot) {
    sample = std::atomic_ref(history[index]).load(std::memory_order_relaxed);
    if (++index == size) {
      index = 0;
    }
  }
  if (head.load(std::memory_order_acquire).frames - end.frames > size - count) {
    snapshot.clear();
  }
}

void recorder::start(unsigned id, unsigned rate, bool past, unsigned source) {
  stop();
  sent = 0;
  ticket = id;
  recent = past && !source;
  if (recent) {
    recall(rate);
    return;
  }
  // Keep the address stable across stops and restarts. The old audio block
  // may still be returning when another take is armed.
  if (!samples) {
    samples =
        std::make_unique_for_overwrite<float[]>(limits::max_rate * limits::recording_seconds);
  }
  limit = rate * limits::recording_seconds;
  if (++generation == 0) {
    ++generation;
  }
  if (source) {
    pickup.store({generation, source}, std::memory_order_release);
  } else {
    armed.store({generation, limit}, std::memory_order_release);
  }
}

void recorder::append(
    unsigned rate,
    std::span<const float> left,
    std::span<const float> right,
    unsigned recent_frames,
    const player::instrument* synth
) noexcept {
  remember(rate, left, right, recent_frames);
  const auto active = armed.load(std::memory_order_acquire);
  if (!active.generation) {
    // The first audio callback copies the cut. Later callbacks cannot overwrite
    // it, even if the last finger lifts while the window reads the take.
    const auto cut = pickup.load(std::memory_order_acquire);
    if (cut.generation && cut.generation != writing.generation) {
      const auto size = limits::max_rate * limits::recording_seconds;
      const auto n = synth ? synth->held_audio(cut.source, {samples.get(), size}) : 0;
      writing = {cut.generation, n};
      published.store(writing, std::memory_order_release);
    }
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
  const auto prefix = published.load(std::memory_order_acquire);
  if (pickup.load(std::memory_order_relaxed).generation && prefix.generation != generation) {
    return {};
  }
  const auto recorded = prefix.generation == generation ? prefix.frames : 0u;
  const auto count = recent ? unsigned(snapshot.size()) : recorded;
  const auto n = std::min(count - sent, 16384u);
  const bool done = sent + n == count && (recent || count == limit ||
                                          !armed.load(std::memory_order_relaxed).generation);
  if (!n && !done) {
    return {};
  }
  const auto* source = recent ? snapshot.data() : samples.get();
  chunk result{ticket, {source + sent, n}, done};
  sent += n;
  if (done) {
    cancel();
  }
  return result;
}
} // namespace knf::host::editor
