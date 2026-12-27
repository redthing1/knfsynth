#include "host/editor/linux/channel.hpp"
#include "knf/patch/catalog.hpp"

#include <array>
#include <cerrno>
#include <cstdint>
#include <cstring>
#include <sys/socket.h>
#include <unistd.h>

namespace knf::host::editor {
namespace {
constexpr size_t maximum = limits::file_bytes + 1024 * 1024;
constexpr size_t prefix = sizeof(uint32_t);
} // namespace

channel::channel(int fd) noexcept : fd(fd), connected(fd >= 0) {}

channel::~channel() {
  close();
}

void channel::close() noexcept {
  if (fd >= 0) {
    ::close(fd);
    fd = -1;
  }
  connected = false;
}

bool channel::flush() noexcept {
  while (connected && sent < outgoing.size()) {
    const auto n =
        ::send(fd, outgoing.data() + sent, outgoing.size() - sent, MSG_NOSIGNAL | MSG_DONTWAIT);
    if (n > 0) {
      sent += size_t(n);
    } else if (n < 0 && errno == EAGAIN) {
      return true;
    } else if (n >= 0 || errno != EINTR) {
      connected = false;
    }
  }
  sent = 0;
  outgoing.clear();
  return connected;
}

bool channel::send(std::string_view message) {
  if (!connected || message.empty() || message.size() > maximum || outgoing.size() > maximum) {
    connected = false;
    return false;
  }
  const uint32_t bytes = uint32_t(message.size());
  outgoing.append(reinterpret_cast<const char*>(&bytes), prefix);
  outgoing.append(message);
  return flush();
}

bool channel::read(const std::function<void(std::string_view)>& receive) {
  std::array<char, 65536> bytes;
  // a large recording can take several iterations. leave time for the host.
  for (int block = 0; connected && block < 32; ++block) {
    const auto n = ::recv(fd, bytes.data(), bytes.size(), MSG_DONTWAIT);
    if (n < 0 && errno == EAGAIN) {
      break;
    }
    if (n < 0 && errno == EINTR) {
      continue;
    }
    if (n <= 0) {
      connected = false;
      break;
    }
    incoming.append(bytes.data(), size_t(n));
    size_t start = 0;
    while (incoming.size() - start >= prefix) {
      uint32_t size{};
      std::memcpy(&size, incoming.data() + start, prefix);
      if (!size || size > maximum) {
        connected = false;
        return false;
      }
      if (incoming.size() - start < prefix + size) {
        break;
      }
      receive(std::string_view(incoming).substr(start + prefix, size));
      start += prefix + size;
    }
    incoming.erase(0, start);
  }
  return connected;
}
} // namespace knf::host::editor
