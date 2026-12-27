#pragma once
#include <filesystem>
#include <string>
#include <string_view>

namespace knf::host::editor {
struct preferences {
  std::filesystem::path directory;

  std::string snapshot() const;
  bool change(std::string_view entry) const;
};

preferences user_preferences();
} // namespace knf::host::editor
