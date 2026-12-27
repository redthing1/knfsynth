#include "host/editor/linux/channel.hpp"
#include "host/editor/view.hpp"

#include <charconv>
#include <fcntl.h>
#include <gdk/gdkx.h>
#include <glib-unix.h>
#include <gtk/gtk.h>

namespace knf::host::editor {
namespace {
class helper {
  channel link{channel::child_fd};
  std::unique_ptr<view> web;
  unsigned writing{};
  extent size{};

  static gboolean focus(GtkWidget* widget, GdkEventButton* event, GtkWidget* shell) noexcept {
    gtk_widget_grab_focus(widget);
    auto* window = gtk_widget_get_window(shell);
    XSetInputFocus(
        GDK_WINDOW_XDISPLAY(window), GDK_WINDOW_XID(window), RevertToParent, event->time
    );
    return false;
  }

  bool attach(uintptr_t handle) {
    if (!handle) {
      return false;
    }

    // a CLAP parent is a plain X11 child and need not speak XEmbed.
    auto* popup = gtk_window_new(GTK_WINDOW_POPUP);
    gtk_widget_realize(popup);
    auto* window = gtk_widget_get_window(popup);
    XReparentWindow(GDK_WINDOW_XDISPLAY(window), GDK_WINDOW_XID(window), handle, 0, 0);
    if (!web->parent(reinterpret_cast<uintptr_t>(popup))) {
      gtk_widget_destroy(popup);
      return false;
    }
    auto* page = gtk_bin_get_child(GTK_BIN(popup));
    g_signal_connect(page, "button-press-event", G_CALLBACK(focus), popup);
    web->resize(size);
    return true;
  }

  void handle(std::string_view packet) {
    if (packet.starts_with('{')) {
      web->reply(std::string(packet));
    } else if (packet == "hide" || packet == "show") {
      web->show(packet == "show");
    } else if (packet.starts_with("parent ")) {
      uintptr_t handle{};
      const auto end = packet.data() + packet.size();
      if (std::from_chars(packet.data() + 7, end, handle).ptr != end || !attach(handle)) {
        gtk_main_quit();
      }
    } else if (packet.starts_with("size ")) {
      extent next{};
      const auto end = packet.data() + packet.size();
      const auto width = std::from_chars(packet.data() + 5, end, next.width);
      if (width.ec == std::errc{} && width.ptr < end && *width.ptr == ' ' &&
          std::from_chars(width.ptr + 1, end, next.height).ec == std::errc{}) {
        size = next;
        web->resize(size);
      }
    }
  }

  static gboolean writable(int, GIOCondition, void* data) noexcept {
    auto& self = *static_cast<helper*>(data);
    if (!self.link.flush()) {
      gtk_main_quit();
    }
    if (self.link.pending()) {
      return G_SOURCE_CONTINUE;
    }
    self.writing = 0;
    return G_SOURCE_REMOVE;
  }

  static gboolean readable(int, GIOCondition, void* data) noexcept try {
    auto& self = *static_cast<helper*>(data);
    if (self.link.read([&](std::string_view packet) { self.handle(packet); })) {
      return G_SOURCE_CONTINUE;
    }
    gtk_main_quit();
    return G_SOURCE_REMOVE;
  } catch (...) {

    gtk_main_quit();
    return G_SOURCE_REMOVE;
  }

public:
  int run() {
    web = view::create([this](std::string_view packet) {
      if (!link.send(packet)) {
        gtk_main_quit();
      } else if (link.pending() && !writing) {
        writing = g_unix_fd_add(link.descriptor(), G_IO_OUT, writable, this);
      }
      return std::string{};
    });
    if (!web) {
      return 1;
    }
    g_unix_fd_add(link.descriptor(), G_IO_IN, readable, this);
    gtk_main();
    return 0;
  }
};
} // namespace
} // namespace knf::host::editor

int main() {
  using namespace knf::host::editor;
  if (fcntl(channel::child_fd, F_SETFD, FD_CLOEXEC) < 0) {
    return 1;
  }
  gdk_set_allowed_backends("x11");
  return helper{}.run();
}
