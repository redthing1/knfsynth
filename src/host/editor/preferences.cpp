#include "host/editor/preferences.hpp"

#include <cstdlib>
#include <fstream>
#include <map>
#ifdef _WIN32
#define NOMINMAX
#include <windows.h>
#else
#include <fcntl.h>
#include <sys/file.h>
#include <unistd.h>
#endif

namespace knf::host::editor {
namespace {
using entries = std::map<std::string, std::string>;
constexpr auto file = "preferences";
constexpr std::size_t max_size = 128 * 1024;

// only short identifiers cross this boundary. never persist patch contents.
bool token(std::string_view text) {
  constexpr auto valid = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_.";
  return text.size() <= 96 && text.find_first_not_of(valid) == std::string_view::npos;
}

bool set_entry(entries& values, std::string_view entry) {
  const auto separator = entry.find('=');
  if (!separator || separator == std::string_view::npos) {
    return false;
  }

  const auto key = entry.substr(0, separator);
  const auto value = entry.substr(separator + 1);
  if (!token(key) || !token(value)) {
    return false;
  }

  if (value.empty()) {
    values.erase(std::string(key));
  } else {
    values[std::string(key)] = value;
  }
  return true;
}

bool read(const std::filesystem::path& path, entries& values) {
  if (!std::filesystem::exists(path)) {
    return true;
  }

  std::ifstream input(path, std::ios::binary | std::ios::ate);
  if (!input || input.tellg() > std::streamoff(max_size)) {
    return false;
  }
  input.seekg(0);
  for (std::string line; std::getline(input, line);) {
    set_entry(values, line);
  }
  return input.eof();
}
} // namespace

preferences user_preferences() {
  using std::filesystem::path;
#ifdef _WIN32
  if (auto* local = _wgetenv(L"LOCALAPPDATA"); local && *local) {
    return {path(local) / "KNF"};
  }
#else
  const auto* home = std::getenv("HOME");
#if defined(__APPLE__)
  if (home && *home) {
    return {path(home) / "Library/Application Support/KNF"};
  }
#else
  const auto* config = std::getenv("XDG_CONFIG_HOME");
  if (config && path(config).is_absolute()) {
    return {path(config) / "knf"};
  }
  if (home && *home) {
    return {path(home) / ".config/knf"};
  }
#endif
#endif
  return {};
}

std::string preferences::snapshot() const try {
  entries values;
  if (directory.empty() || !read(directory / file, values)) {
    return {};
  }

  std::string data = R"({"preferences":{)";
  for (const auto& [key, value] : values) {
    if (data.back() != '{') {
      data += ',';
    }
    data += '"' + key + "\":\"" + value + '"';
  }
  return data + "}}";
} catch (const std::filesystem::filesystem_error&) {

  return {};
}

bool preferences::change(std::string_view entry) const try {
  if (directory.empty()) {
    return false;
  }

  // independent plugin windows share a file. merge just this key with the
  // latest values under a short lock, then publish the whole file at once.
  std::filesystem::create_directories(directory);

#ifdef _WIN32
  struct lock {
    HANDLE handle;

    ~lock() {
      if (handle != INVALID_HANDLE_VALUE) {
        CloseHandle(handle);
      }
    }
  } guard{CreateFileW(
      (directory / "preferences.lock").c_str(),
      GENERIC_WRITE,
      0,
      nullptr,
      OPEN_ALWAYS,
      FILE_FLAG_DELETE_ON_CLOSE,
      nullptr
  )};

  if (guard.handle == INVALID_HANDLE_VALUE) {
    return false;
  }
#else
  struct lock {
    int fd;

    ~lock() {
      if (fd >= 0) {
        ::close(fd);
      }
    }
  } guard{::open(directory.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC)};

  if (guard.fd < 0 || ::flock(guard.fd, LOCK_EX | LOCK_NB)) {
    return false;
  }
#endif

  entries values;
  if (!read(directory / file, values) || !set_entry(values, entry)) {
    return false;
  }

  const auto pending = directory / "preferences.tmp";
  std::ofstream output(pending, std::ios::binary);
  for (const auto& [key, value] : values) {
    output << key << '=' << value << '\n';
  }
  const auto size = output.tellp();
  output.close();
  if (!output || size < 0 || size > std::streamoff(max_size)) {
    std::filesystem::remove(pending);
    return false;
  }
  std::filesystem::rename(pending, directory / file);
  return true;
} catch (const std::filesystem::filesystem_error&) {

  return false;
}
} // namespace knf::host::editor
