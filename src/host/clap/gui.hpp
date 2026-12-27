#pragma once

#include "host/editor/connection.hpp"
#include <clap/clap.h>

#if defined(__linux__)
#include "host/editor/linux/window.hpp"
#else
#include "host/editor/view.hpp"
#endif

namespace knf::clap {
struct instance;
void wake(instance&) noexcept;

#if defined(__linux__)
using embedded = host::editor::window;
bool watch(instance&) noexcept;
void unwatch(instance&) noexcept;
extern const clap_plugin_posix_fd_support_t descriptors;
#else
using embedded = host::editor::view;
#endif

struct editor_state {
  host::editor::connection link;
  std::unique_ptr<embedded> window;
  host::editor::extent size{};
  double rate{};
#if defined(__linux__)
  clap_posix_fd_flags_t interest{};
#endif

  explicit editor_state(host::session& session) : link(session) {}
};

void edit(instance&, host::performance&, const clap_output_events_t*) noexcept;
extern const clap_plugin_gui_t gui;
} // namespace knf::clap
