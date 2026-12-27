#pragma once

#include "host/standalone/midi_queue.hpp"
#include "host/standalone/ports.hpp"
#include <RtMidi.h>

namespace knf::host::standalone {
class midi_input {
  midi_queue& destination;
  std::unique_ptr<rt::midi::RtMidiIn> port;
  std::vector<std::string> available;
  std::string selection;
  unsigned occurrence{};
  bool connected{};

  void close() noexcept;
  std::vector<std::string> scan();
  unsigned match(const std::vector<std::string>& names) const;

public:
  explicit midi_input(midi_queue& target) : destination(target) {}

  ~midi_input();
  void check();
  port_list inputs();
  bool choose(unsigned);

  bool online() const noexcept {
    return connected;
  }
};
} // namespace knf::host::standalone
