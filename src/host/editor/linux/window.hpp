#pragma once
#include "host/editor/linux/channel.hpp"
#include "host/editor/view.hpp"

#include <sys/types.h>

namespace knf::host::editor {
// GTK owns a process-wide event handler. keep it out of the DAW and let
// the host dispatch this socket alongside the rest of its window events.
class window {
  view::receiver receive;
  channel link;
  pid_t child{};
  extent size{};
  uintptr_t handle{};
  explicit window(view::receiver);

public:
  static std::unique_ptr<window> create(view::receiver);
  ~window();

  bool parent(uintptr_t);
  void resize(extent);
  void show(bool);

  int descriptor() const noexcept {
    return link.descriptor();
  }

  bool pending() const noexcept {
    return link.pending();
  }

  bool service();
};
} // namespace knf::host::editor
