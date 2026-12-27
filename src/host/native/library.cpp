#include "host/native/library.hpp"

namespace knf::host {
std::string_view library_script() noexcept {
  static constexpr unsigned char bytes[]{
#include "embedded/library.inc"
  };
  return {reinterpret_cast<const char*>(bytes), sizeof(bytes)};
}

std::span<const preset> library() noexcept {
  static const auto script = library_script();
  static const preset entries[]{
#include "presets.inc"
  };
  return entries;
}
} // namespace knf::host
