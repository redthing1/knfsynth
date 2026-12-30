#include "host/native/library.hpp"
#include "knf/patch/catalog.hpp"

#include <fstream>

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

// Startup, host preset loads and native file drops have the same size limit.
std::string read_patch(const std::filesystem::path& file) {
  std::error_code error;
  if (!std::filesystem::is_regular_file(file, error)) {
    return {};
  }
  std::ifstream input(file, std::ios::binary | std::ios::ate);
  const std::streamoff size = input.tellg();
  if (size <= 0 || size > std::streamoff(limits::file_bytes)) {
    return {};
  }
  std::string bytes(std::size_t(size), '\0');
  if (!input.seekg(0).read(bytes.data(), size)) {
    return {};
  }
  if (bytes.starts_with("\xef\xbb\xbf")) {
    bytes.erase(0, 3);
  }
  return bytes;
}
} // namespace knf::host
