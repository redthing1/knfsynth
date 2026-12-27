#pragma once

#include "host/standalone/ports.hpp"
#include "host/standalone/runtime.hpp"
#include <miniaudio.h>

namespace knf::host::standalone {
class audio_output {
  runtime& app;
  ma_context context{};
  ma_device stream{};
  bool initialized{}, opened{};
  std::atomic<unsigned> callbacks{};
  unsigned previous{};
  unsigned period{};
  std::vector<ma_device_id> available;
  std::optional<ma_device_id> selection;

  bool prepare();
  void close() noexcept;
  static void play(ma_device*, void*, const void*, ma_uint32) noexcept;

public:
  explicit audio_output(runtime& app) : app(app) {}

  ~audio_output();

  bool start();
  void check();
  port_list outputs();
  port_list buffer() const;
  bool choose_output(unsigned);
  bool choose_buffer(unsigned);

  unsigned frames() const noexcept {
    return period;
  }

  bool online() const noexcept {
    return opened;
  }
};
} // namespace knf::host::standalone
