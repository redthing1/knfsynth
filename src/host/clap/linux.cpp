#include "host/clap/plugin.hpp"

namespace knf::clap {
namespace {
constexpr auto extension = CLAP_EXT_POSIX_FD_SUPPORT;
constexpr clap_posix_fd_flags_t reading = CLAP_POSIX_FD_READ | CLAP_POSIX_FD_ERROR;

void lost(instance& plugin) noexcept {
  unwatch(plugin);
  plugin.ui.link.close();
  wake(plugin);
  if (auto* host = plugin.extension<clap_host_gui_t>(CLAP_EXT_GUI)) {
    host->closed(plugin.host, true);
  }
}

void CLAP_ABI service(const clap_plugin_t* self, int fd, clap_posix_fd_flags_t flags) noexcept
    try {
  auto& plugin = get(self);
  if (!plugin.ui.window || plugin.ui.window->descriptor() != fd || !plugin.ui.interest) {
    return;
  }
  if ((flags & CLAP_POSIX_FD_ERROR) || !plugin.ui.window->service()) {
    lost(plugin);
    return;
  }
  const auto needed =
      reading | (plugin.ui.window->pending() ? unsigned(CLAP_POSIX_FD_WRITE) : 0u);
  if (needed != plugin.ui.interest) {
    auto* events = plugin.extension<clap_host_posix_fd_support_t>(extension);
    if (!events || !events->modify_fd(plugin.host, fd, needed)) {
      lost(plugin);
      return;
    }
    plugin.ui.interest = needed;
  }
} catch (...) {

  lost(get(self));
}
} // namespace

bool watch(instance& plugin) noexcept {
  auto* events = plugin.extension<clap_host_posix_fd_support_t>(extension);
  if (!events || !events->register_fd(plugin.host, plugin.ui.window->descriptor(), reading)) {
    return false;
  }
  plugin.ui.interest = reading;
  return true;
}

void unwatch(instance& plugin) noexcept {
  if (!plugin.ui.interest) {
    return;
  }
  plugin.ui.interest = 0;
  if (auto* events = plugin.extension<clap_host_posix_fd_support_t>(extension)) {
    events->unregister_fd(plugin.host, plugin.ui.window->descriptor());
  }
}

const clap_plugin_posix_fd_support_t descriptors{service};
} // namespace knf::clap
