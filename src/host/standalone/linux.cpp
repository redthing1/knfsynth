#include "host/standalone/application.hpp"
#include <cstdio>
#include <gtk/gtk.h>

namespace {
using namespace knf::host;

gboolean close_window(GtkWidget*, GdkEvent*, gpointer) noexcept {
  gtk_main_quit();
  return true;
}

gboolean check_devices(gpointer data) noexcept {
  static_cast<standalone::application*>(data)->check();
  return G_SOURCE_CONTINUE;
}

void set_icon(GtkWindow* window) {
  static constexpr unsigned char bytes[]{
#include "embedded/icon.inc"
  };
  auto* stream = g_memory_input_stream_new_from_data(bytes, sizeof(bytes), nullptr);
  auto* icon = gdk_pixbuf_new_from_stream(stream, nullptr, nullptr);
  g_object_unref(stream);
  if (icon) {
    gtk_window_set_icon(window, icon);
    g_object_unref(icon);
  } else {
    gtk_window_set_icon_name(window, KNF_APP_ID);
  }
}

int run(int argc, char** argv) {
  g_set_prgname(KNF_APP_ID);
  g_set_application_name("KNF");
  if (!gtk_init_check(&argc, &argv)) {
    std::fputs("KNF could not open a display.\n", stderr);
    return 1;
  }
  gdk_set_program_class("KNF");
  auto app = std::make_unique<standalone::application>();
  if (!app->open(argc > 1 ? argv[1] : "")) {
    std::fputs("KNF could not load the patch.\n", stderr);
    return 1;
  }

  auto* shell = gtk_window_new(GTK_WINDOW_TOPLEVEL);
  gtk_window_set_title(GTK_WINDOW(shell), "KNF");
  set_icon(GTK_WINDOW(shell));
  constexpr editor::extent size;
  gtk_window_set_default_size(GTK_WINDOW(shell), size.width, size.height);
  gtk_widget_set_size_request(shell, editor::minimum.width, editor::minimum.height);
  g_signal_connect(shell, "delete-event", G_CALLBACK(close_window), nullptr);
  if (!app->attach(reinterpret_cast<uintptr_t>(shell))) {
    gtk_widget_destroy(shell);
    return 1;
  }

  const auto timer = g_timeout_add_seconds(2, check_devices, app.get());
  gtk_main();
  g_source_remove(timer);
  return 0;
}
} // namespace

int main(int argc, char** argv) try {
  return run(argc, argv);
} catch (const std::exception& error) {

  std::fprintf(stderr, "KNF: %s\n", error.what());
  return 1;
}
