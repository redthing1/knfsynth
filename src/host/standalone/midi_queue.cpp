#include "host/standalone/midi_queue.hpp"

namespace knf::host::standalone {
namespace {
void release_input(performance& output) noexcept {
  output.play(output.keys.disconnect());
  output.play(output.keys.midi(0xb0, 121, 0));
}
} // namespace

void midi_queue::push(message event) noexcept {
  const auto slot = written.load(std::memory_order_relaxed);
  if (slot - read.load(std::memory_order_acquire) == items.size()) {
    overflow.store(true, std::memory_order_release);
    return;
  }
  items[slot % items.size()] = event;
  written.store(slot + 1, std::memory_order_release);
}

void midi_queue::send(std::span<const unsigned char> bytes) noexcept {
  if (bytes.size() < 2 || bytes.front() < 0x80 || bytes.front() > 0xef) {
    return;
  }
  const auto type = bytes.front() >> 4;
  const auto size = type == 0xc || type == 0xd ? 2u : 3u;
  if (bytes.size() == size) {
    message event{bytes[0], bytes[1]};
    if (size == 3) {
      event.second = bytes[2];
    }
    push(event);
  }
}

void midi_queue::unplug() noexcept {
  push({});
}

void midi_queue::discard() noexcept {
  overflow.store(false, std::memory_order_release);
  read.store(written.load(std::memory_order_acquire), std::memory_order_release);
}

void midi_queue::consume(performance& output) noexcept {
  auto cursor = read.load(std::memory_order_relaxed);
  const bool lost = overflow.exchange(false, std::memory_order_acq_rel);
  const auto limit = written.load(std::memory_order_acquire);
  if (lost) {
    // a missing note-off would otherwise leave the old port sounding.
    release_input(output);
    cursor = limit;
  }
  while (cursor != limit) {
    const auto& event = items[cursor++ % items.size()];
    if (event.status) {
      output.play(output.keys.midi(event.status, event.first, event.second));
    } else {
      release_input(output);
    }
  }
  read.store(cursor, std::memory_order_release);
}
} // namespace knf::host::standalone
