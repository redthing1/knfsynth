#include "host/editor/view.hpp"

#include <gtk/gtk.h>
#include <utility>
#include <webkit2/webkit2.h>

namespace knf::host::editor {
namespace {
class gtk_view final : public view {
  GtkWidget* shell{};
  GtkWidget* web{};
  WebKitUserContentManager* manager{};
  GtkFileChooserNative* dialog{};
  std::string saving;

  static void reported(
      WebKitUserContentManager*, WebKitJavascriptResult* result, gtk_view* self
  ) noexcept {
    auto* data = webkit_javascript_result_get_js_value(result);
    if (jsc_value_is_string(data)) {
      auto* text = jsc_value_to_string(data);
      self->message(text);
      g_free(text);
    }
  }

  static void crashed(
      WebKitWebView*, WebKitWebProcessTerminationReason, gtk_view* self
  ) noexcept {
    self->close_dialog();
    self->terminated();
  }

  void load() override {
    const auto html = page();
    webkit_web_view_load_html(WEBKIT_WEB_VIEW(web), html.c_str(), "about:blank");
  }

  static gboolean navigation(
      WebKitWebView*, WebKitPolicyDecision* decision, WebKitPolicyDecisionType type, gpointer
  ) noexcept {
    if (type == WEBKIT_POLICY_DECISION_TYPE_RESPONSE) {
      return false;
    }
    auto* action = webkit_navigation_policy_decision_get_navigation_action(
        WEBKIT_NAVIGATION_POLICY_DECISION(decision)
    );
    auto* request = webkit_navigation_action_get_request(action);
    if (g_strcmp0(webkit_uri_request_get_uri(request), "about:blank") == 0) {
      return false;
    }
    webkit_policy_decision_ignore(decision);
    return true;
  }

  // WebKitGTK can expose file manager drags as URI text with no DOM Files.
  // Associate the local filename with the native drag, never with a page
  // message. Only read it once the user actually drops it.
  static void offered(
      GtkWidget*,
      GdkDragContext* drag,
      gint,
      gint,
      GtkSelectionData* data,
      guint,
      guint,
      gpointer
  ) noexcept {
    auto** uris = gtk_selection_data_get_uris(data);
    if (!uris) {
      return;
    }
    auto* path = uris[0] ? g_filename_from_uri(uris[0], nullptr, nullptr) : nullptr;
    g_strfreev(uris);
    if (!path) {
      return;
    }
    if (patch_filename(path)) {
      g_object_set_data_full(G_OBJECT(drag), "knf-patch", path, g_free);
    } else {
      g_free(path);
    }
  }

  static gboolean dropped(
      GtkWidget*, GdkDragContext* drag, gint, gint, guint time, gtk_view* self
  ) noexcept {
    const auto* path = static_cast<const char*>(g_object_get_data(G_OBJECT(drag), "knf-patch"));
    if (!path) {
      return false;
    }
    gtk_drag_finish(drag, self->drop_patch(path), false, time);
    return true;
  }

  void reply(const std::string& data) override {
    GVariantDict dict;
    g_variant_dict_init(&dict, nullptr);
    g_variant_dict_insert(&dict, "packet", "s", data.c_str());
    auto* args = g_variant_ref_sink(g_variant_dict_end(&dict));
    webkit_web_view_call_async_javascript_function(
        WEBKIT_WEB_VIEW(web),
        "KNF.receive(JSON.parse(packet))",
        -1,
        args,
        nullptr,
        nullptr,
        nullptr,
        nullptr,
        nullptr
    );
    g_variant_unref(args);
  }

  void close_dialog() noexcept {
    if (dialog) {
      g_signal_handlers_disconnect_by_data(dialog, this);
      gtk_native_dialog_destroy(GTK_NATIVE_DIALOG(dialog));
      g_clear_object(&dialog);
      saving.clear();
    }
  }

  static void selected(GtkNativeDialog* sender, int response, gtk_view* self) noexcept {
    if (response == GTK_RESPONSE_ACCEPT) {
      auto* file = gtk_file_chooser_get_file(GTK_FILE_CHOOSER(sender));
      if (file) {
        const auto& text = self->saving;
        if (!g_file_replace_contents(
                file,
                text.data(),
                text.size(),
                nullptr,
                false,
                G_FILE_CREATE_NONE,
                nullptr,
                nullptr,
                nullptr
            )) {
          self->reply(R"({"error":"Could not save file"})");
        }
        g_object_unref(file);
      }
    }
    self->close_dialog();
  }

  void save(std::string name, std::string text) override {
    if (!shell || dialog) {
      return;
    }
    saving = std::move(text);
    dialog = gtk_file_chooser_native_new(
        "Save", GTK_WINDOW(shell), GTK_FILE_CHOOSER_ACTION_SAVE, nullptr, nullptr
    );
    auto* picker = GTK_FILE_CHOOSER(dialog);
    gtk_file_chooser_set_do_overwrite_confirmation(picker, true);
    gtk_file_chooser_set_current_name(picker, name.c_str());
    g_signal_connect(dialog, "response", G_CALLBACK(selected), this);
    gtk_native_dialog_show(GTK_NATIVE_DIALOG(dialog));
  }

public:
  explicit gtk_view(receiver callback) : view(std::move(callback)) {}

  bool start() {
    manager = webkit_user_content_manager_new();
    g_signal_connect(manager, "script-message-received::knf", G_CALLBACK(reported), this);
    if (!webkit_user_content_manager_register_script_message_handler(manager, "knf")) {
      return false;
    }
    // An ephemeral view on the default context starts two network processes.
    // The whole context can be private for this single embedded document.
    auto* context = webkit_web_context_new_ephemeral();
    webkit_web_context_set_cache_model(context, WEBKIT_CACHE_MODEL_DOCUMENT_VIEWER);
    web = GTK_WIDGET(g_object_new(
        WEBKIT_TYPE_WEB_VIEW, "user-content-manager", manager, "web-context", context, nullptr
    ));
    g_object_unref(context);
    g_object_ref_sink(web);
    auto* content = WEBKIT_WEB_VIEW(web);
    const GdkRGBA color{.1, .1, .1, 1};
    webkit_web_view_set_background_color(content, &color);
    g_signal_connect(web, "drag-data-received", G_CALLBACK(offered), this);
    g_signal_connect(web, "drag-drop", G_CALLBACK(dropped), this);
    g_signal_connect(web, "decide-policy", G_CALLBACK(navigation), this);
    g_signal_connect(web, "web-process-terminated", G_CALLBACK(crashed), this);
    return true;
  }

  ~gtk_view() override {
    close_dialog();
    if (manager) {
      g_signal_handlers_disconnect_by_data(manager, this);
      webkit_user_content_manager_unregister_script_message_handler(manager, "knf");
      g_object_unref(manager);
    }
    if (web) {
      g_signal_handlers_disconnect_by_data(web, this);
      webkit_web_view_stop_loading(WEBKIT_WEB_VIEW(web));
      gtk_widget_destroy(web);
      g_object_unref(web);
    }
    if (shell) {
      gtk_widget_destroy(shell);
      g_object_unref(shell);
    }
  }

  bool parent(uintptr_t handle) override {
    if (!handle || shell) {
      return false;
    }
    shell = reinterpret_cast<GtkWidget*>(handle);
    g_object_ref_sink(shell);
    gtk_container_add(GTK_CONTAINER(shell), web);
    load();
    return true;
  }

  void resize(extent size) override {
    if (shell) {
      const unsigned scale = gtk_widget_get_scale_factor(shell);
      gtk_window_resize(GTK_WINDOW(shell), size.width / scale, size.height / scale);
    }
  }

  void show(bool visible) override {
    if (!shell) {
      return;
    }
    if (visible) {
      gtk_widget_show_all(shell);
    } else {
      gtk_widget_hide(shell);
    }
  }
};
} // namespace

std::unique_ptr<view> view::create(receiver callback) {
  if (!gtk_init_check(nullptr, nullptr)) {
    return {};
  }
  auto window = std::make_unique<gtk_view>(std::move(callback));
  if (!window->start()) {
    return {};
  }
  return window;
}
} // namespace knf::host::editor
