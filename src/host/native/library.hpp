#pragma once
#include "host/native/device.hpp"

#include <filesystem>
#include <span>
#include <string>
#include <string_view>

namespace knf::host {
struct preset {
  device kind;
  const char* key;
  const char* title;
  const char* category;
  bool initial;
  std::string_view file;
};

// built from the same ordered files and metadata as the offline browser library.
std::span<const preset> library() noexcept;
std::string_view library_script() noexcept;
std::string read_patch(const std::filesystem::path&);

inline std::string initial_patch(device kind) {
  for (const auto& entry : library()) {
    if (entry.initial && entry.kind == kind) {
      return std::string(entry.file);
    }
  }
  return {};
}
} // namespace knf::host
