#pragma once

#include "host/native/session.hpp"

namespace knf::host::standalone {
// one open input at a time. the MIDI callback only writes, the audio
// callback only reads. the window can unplug once the old input is closed.
class midi_queue {
  struct message {
    unsigned char status{}, first{}, second{};
  };

  std::array<message, 1024> items;
  std::atomic<unsigned> written{}, read{};
  std::atomic<bool> overflow{};

  void push(message) noexcept;

public:
  void send(std::span<const unsigned char> bytes) noexcept;
  void unplug() noexcept;
  void discard() noexcept;
  void consume(performance& output) noexcept;
};
} // namespace knf::host::standalone
