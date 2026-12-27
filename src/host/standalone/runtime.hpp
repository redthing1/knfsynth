#pragma once

#include "host/editor/connection.hpp"
#include "host/standalone/midi_queue.hpp"

namespace knf::host::standalone {
class runtime {
  session project;
  editor::connection window{project};
  performance& apply_edits() noexcept;

public:
  // the output adapter converts this rate if needed. changing outputs
  // leaves the instrument, edits, clock and loaded samples in place.
  static constexpr unsigned rate = 48000;
  midi_queue input;

  bool open(std::string file);
  std::string message(std::string_view packet, bool online);
  void resume() noexcept;
  void render(float* stereo, unsigned frames) noexcept;
};
} // namespace knf::host::standalone
