#pragma once

#include "host/editor/view.hpp"
#include "host/standalone/input.hpp"
#include "host/standalone/output.hpp"
#include <filesystem>

namespace knf::host::standalone {
class application {
  // the devices must stop their callbacks before the session goes away.
  runtime session;
  audio_output audio{session};
  midi_input midi{session.input};
  std::unique_ptr<editor::view> window;

  std::string receive(std::string_view packet);
  std::string devices(std::string_view request);
  std::string report(
      std::string_view menu = {}, const port_list& options = {}, bool ok = true
  ) const;

public:
  bool open(const std::filesystem::path& file = {});
  bool attach(uintptr_t parent);

  void resize(editor::extent size) {
    window->resize(size);
  }

  void check() noexcept;
};
} // namespace knf::host::standalone
