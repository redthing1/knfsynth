#pragma once

#include "../knf/check.hpp"
#include <clap/clap.h>
#include <string>
#include <string_view>

template <class T> const T& extension(const clap_plugin_t* plugin, const char* id) {
  auto* ext = static_cast<const T*>(plugin->get_extension(plugin, id));
  CHECK(ext);
  return *ext;
}

std::string save(const clap_plugin_t*);
bool restore(const clap_plugin_t*, std::string_view);
void play(const clap_plugin_t*, const std::string& name);
