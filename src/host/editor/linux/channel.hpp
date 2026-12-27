#pragma once

#include <functional>
#include <string>
#include <string_view>

namespace knf::host::editor {
// each window gets a private socket. the host and the window both run
// event loops, so neither may wait for the other to finish a message.
class channel {
  int fd{-1};
  std::string incoming, outgoing;
  size_t sent{};
  bool connected{};

public:
  static constexpr int child_fd = 3;

  explicit channel(int fd = -1) noexcept;
  ~channel();
  channel(const channel&) = delete;
  channel& operator=(const channel&) = delete;

  int descriptor() const noexcept {
    return fd;
  }

  bool pending() const noexcept {
    return !outgoing.empty();
  }

  void open(int socket) noexcept {
    close();
    fd = socket;
    connected = true;
  }

  void close() noexcept;
  bool flush() noexcept;
  bool send(std::string_view message);
  bool read(const std::function<void(std::string_view)>& receive);
};
} // namespace knf::host::editor
