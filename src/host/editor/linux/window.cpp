#include "host/editor/linux/window.hpp"
#include <cerrno>
#include <csignal>
#include <dlfcn.h>
#include <filesystem>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>
#include <utility>

namespace knf::host::editor {
namespace {
pid_t launch(const std::filesystem::path& path, int fd, int parent) noexcept {
  posix_spawn_file_actions_t actions;
  if (posix_spawn_file_actions_init(&actions) != 0) {
    return -1;
  }
  int error = posix_spawn_file_actions_adddup2(&actions, fd, channel::child_fd);
  if (!error && parent != channel::child_fd) {
    error = posix_spawn_file_actions_addclose(&actions, parent);
  }
#if defined(__GLIBC__)
#if __GLIBC_PREREQ(2, 34)
  if (!error) {
    error = posix_spawn_file_actions_addclosefrom_np(&actions, channel::child_fd + 1);
  }
#endif
#endif
  pid_t child{};
  if (!error) {
    char name[] = "KNF-editor";
    char* argv[] = {name, nullptr};
    error = posix_spawn(&child, path.c_str(), &actions, nullptr, argv, environ);
  }
  posix_spawn_file_actions_destroy(&actions);
  return error ? -1 : child;
}
} // namespace

std::unique_ptr<window> window::create(view::receiver handler) {
  Dl_info module{};
  if (!dladdr(reinterpret_cast<const void*>(&window::create), &module) || !module.dli_fname) {
    return {};
  }
  const auto helper = std::filesystem::path(module.dli_fname).parent_path() / "KNF-editor";
  auto result = std::unique_ptr<window>(new window(std::move(handler)));
  int pair[2];
  if (socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, pair) != 0) {
    return {};
  }
  const auto pid = launch(helper, pair[1], pair[0]);
  ::close(pair[1]);
  if (pid <= 0) {
    ::close(pair[0]);
    return {};
  }
  result->child = pid;
  result->link.open(pair[0]);
  return result;
}

window::window(view::receiver handler) : receive(std::move(handler)) {}

window::~window() {
  link.close();
  if (child <= 0) {
    return;
  }
  // the helper has no project state. it may be inside a modal file chooser.
  if (waitpid(child, nullptr, WNOHANG) == 0) {
    kill(child, SIGTERM);
    while (waitpid(child, nullptr, 0) < 0 && errno == EINTR) {
    }
  }
}

bool window::parent(uintptr_t target) {
  if (!target || handle) {
    return false;
  }
  handle = target;
  resize(size);
  return link.send("parent " + std::to_string(handle));
}

void window::resize(extent value) {
  size = value;
  if (handle) {
    link.send("size " + std::to_string(size.width) + " " + std::to_string(size.height));
  }
}

void window::show(bool visible) {
  link.send(visible ? "show" : "hide");
}

bool window::service() {
  return link.flush() && link.read([this](std::string_view message) {
    auto response = receive(message);
    if (!response.empty()) {
      link.send(response);
    }
  });
}
} // namespace knf::host::editor
