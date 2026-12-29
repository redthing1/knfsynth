#pragma once

#include "check.hpp"
#include "host/native/library.hpp"

#include <string>

namespace fixture {

inline std::string preset_file(std::string_view key) {
  for (const auto& sound : knf::host::library()) {
    if (key == sound.key) {
      return std::string(sound.file);
    }
  }
  return {};
}

inline std::string published(std::string_view key, std::string_view bindings) {
  std::string file = preset_file(key);
  constexpr std::string_view lanes = R"("automation":[)";
  const auto start = file.find(lanes);
  CHECK(start != file.npos);
  const auto first = start + lanes.size();
  file.replace(first, file.find(']', first) - first, bindings);
  return file;
}

} // namespace fixture
