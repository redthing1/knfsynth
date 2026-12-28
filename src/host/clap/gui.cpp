#include "host/clap/plugin.hpp"

#include <algorithm>

namespace knf::clap {
void wake(instance& plugin) noexcept {
  if (auto* params = plugin.extension<clap_host_params_t>(CLAP_EXT_PARAMS)) {
    if (params->request_flush) {
      params->request_flush(plugin.host);
    }
  }
  if (plugin.host->request_process) {
    plugin.host->request_process(plugin.host);
  }
}

namespace {
#ifdef __APPLE__
constexpr auto window_api = CLAP_WINDOW_API_COCOA;
#elif defined(_WIN32)
constexpr auto window_api = CLAP_WINDOW_API_WIN32;
#else
constexpr auto window_api = CLAP_WINDOW_API_X11;
#endif

bool CLAP_ABI supports(const clap_plugin_t*, const char* api, bool floating) noexcept {
  return !floating && api && std::string_view(api) == window_api;
}

bool CLAP_ABI preferred(const clap_plugin_t*, const char** api, bool* floating) noexcept {
  if (!api || !floating) {
    return false;
  }
  *api = window_api;
  *floating = false;
  return true;
}

std::string message(instance& plugin, std::string_view data) {
  using host::editor::result;
  const auto status = plugin.ui.link.receive(data);
  switch (status) {
  case result::ready:
    wake(plugin);
    [[fallthrough]];
  case result::poll:
    return plugin.ui.link.display(plugin.ui.rate);
  case result::invalid:
    return R"({"error":"Edit could not be applied"})";
  case result::loaded:
    plugin.rescan();
    wake(plugin);
    [[fallthrough]];
  case result::changed:
    if (auto* state = plugin.extension<clap_host_state_t>(CLAP_EXT_STATE)) {
      state->mark_dirty(plugin.host);
    }
    break;
  case result::sent:
    wake(plugin);
    break;
  case result::ignored:
    break;
  }
  return {};
}

bool CLAP_ABI create(const clap_plugin_t* self, const char* api, bool floating) noexcept try {
  auto& plugin = get(self);
  if (plugin.ui.window || !supports(self, api, floating)) {
    return false;
  }
  auto window =
      embedded::create([&plugin](std::string_view packet) { return message(plugin, packet); });
  if (!window) {
    return false;
  }
  window->resize(plugin.ui.size);
  plugin.ui.window = std::move(window);
#if defined(__linux__)
  if (!watch(plugin)) {
    plugin.ui.window.reset();
    return false;
  }
#endif
  return true;
} catch (...) {

  return false;
}

void CLAP_ABI destroy(const clap_plugin_t* self) noexcept {
  auto& plugin = get(self);
#if defined(__linux__)
  unwatch(plugin);
#endif
  plugin.ui.link.close();
  plugin.ui.window.reset();
  wake(plugin);
}

bool CLAP_ABI scale(const clap_plugin_t*, double) noexcept {
  return false;
}

bool CLAP_ABI size(const clap_plugin_t* self, uint32_t* width, uint32_t* height) noexcept {
  const auto& plugin = get(self);
  if (!plugin.ui.window || !width || !height) {
    return false;
  }
  *width = plugin.ui.size.width;
  *height = plugin.ui.size.height;
  return true;
}

bool CLAP_ABI resizable(const clap_plugin_t*) noexcept {
  return true;
}

bool CLAP_ABI hints(const clap_plugin_t*, clap_gui_resize_hints_t* out) noexcept {
  if (!out) {
    return false;
  }
  *out = {true, true, false, 0, 0};
  return true;
}

bool CLAP_ABI adjust(const clap_plugin_t*, uint32_t* width, uint32_t* height) noexcept {
  if (!width || !height) {
    return false;
  }
  *width = std::clamp(*width, host::editor::minimum.width, 16384u);
  *height = std::clamp(*height, host::editor::minimum.height, 16384u);
  return true;
}

bool CLAP_ABI resize(const clap_plugin_t* self, uint32_t width, uint32_t height) noexcept {
  auto& plugin = get(self);
  if (!plugin.ui.window || !width || !height) {
    return false;
  }
  adjust(self, &width, &height);
  plugin.ui.size = {width, height};
  plugin.ui.window->resize(plugin.ui.size);
  return true;
}

bool CLAP_ABI parent(const clap_plugin_t* self, const clap_window_t* target) noexcept try {
  auto& window = get(self).ui.window;
  if (!window || !target || !supports(self, target->api, false)) {
    return false;
  }
#ifdef __APPLE__
  return window->parent(reinterpret_cast<uintptr_t>(target->cocoa));
#elif defined(_WIN32)
  return window->parent(reinterpret_cast<uintptr_t>(target->win32));
#else
  return window->parent(target->x11);
#endif
} catch (...) {

  return false;
}

bool CLAP_ABI transient(const clap_plugin_t*, const clap_window_t*) noexcept {
  return false;
}

void CLAP_ABI title(const clap_plugin_t*, const char*) noexcept {}

bool CLAP_ABI visible(const clap_plugin_t* self, bool show) noexcept {
  auto& plugin = get(self);
  if (auto& window = plugin.ui.window) {
    plugin.ui.link.show(show);
    if (!show) {
      wake(plugin);
    }
    window->show(show);
    return true;
  }
  return false;
}

bool CLAP_ABI show(const clap_plugin_t* self) noexcept {
  return visible(self, true);
}

bool CLAP_ABI hide(const clap_plugin_t* self) noexcept {
  return visible(self, false);
}
} // namespace

const clap_plugin_gui_t gui{
    supports,
    preferred,
    create,
    destroy,
    scale,
    size,
    resizable,
    hints,
    adjust,
    resize,
    parent,
    transient,
    title,
    show,
    hide
};
} // namespace knf::clap
