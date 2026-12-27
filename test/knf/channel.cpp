#include "host/editor/linux/channel.hpp"
#include "check.hpp"

#include <cstdint>
#include <sys/socket.h>

using knf::host::editor::channel;

namespace {
void transfer() {
  int pair[2];
  CHECK(socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, pair) == 0);
  const int size = 16384;
  CHECK(setsockopt(pair[0], SOL_SOCKET, SO_SNDBUF, &size, sizeof(size)) == 0);
  channel host(pair[0]), window(pair[1]);

  std::string file(7200123, 'a');
  file.replace(15800, 15, "recording");
  file[3011984] = '\0';
  CHECK(host.send(file));
  CHECK(host.pending());
  CHECK(host.send("later"));
  CHECK(window.send("pressed"));
  unsigned received{};
  CHECK(host.read([&](std::string_view packet) {
    CHECK(packet == "pressed");
    ++received;
  }));
  CHECK(received == 1);

  for (int attempt = 0; attempt < 4096 && received < 3; ++attempt) {
    CHECK(host.flush());
    CHECK(window.read([&](std::string_view packet) {
      if (received == 1) {
        CHECK(packet == file);
      } else {
        CHECK(received == 2 && packet == "later");
      }
      ++received;
    }));
  }
  CHECK(received == 3 && !host.pending());
  window.close();
  CHECK(!host.send("poll"));
}

void incomplete() {
  int pair[2];
  CHECK(socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, pair) == 0);
  channel host(pair[0]), window(pair[1]);
  const uint32_t bytes = 508;
  CHECK(send(pair[0], &bytes, sizeof(bytes), 0) == sizeof(bytes));
  CHECK(send(pair[0], "oops", 4, 0) == 4);
  host.close();
  CHECK(!window.read([](auto) { CHECK(false); }));
}
} // namespace

int main() {
  transfer();
  incomplete();
}
