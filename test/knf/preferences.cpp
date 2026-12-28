#include "host/editor/preferences.hpp"
#include "check.hpp"

#include <fstream>
#ifdef _WIN32
#include <process.h>
#else
#include <unistd.h>
#endif

using knf::host::editor::preferences;

int main() {
#ifdef _WIN32
  const auto pid = ::_getpid();
#else
  const auto pid = ::getpid();
#endif
  const auto path =
      std::filesystem::temp_directory_path() / ("knf-preferences-" + std::to_string(pid));
  CHECK(!std::filesystem::exists(path));

  const preferences first{path}, second{path};
  CHECK(first.snapshot() == R"({"preferences":{}})");
  CHECK(!std::filesystem::exists(path));
  CHECK(first.change("theme=plum"));
  CHECK(second.change("star.ghosts=1"));
  CHECK(first.snapshot() == R"({"preferences":{"star.ghosts":"1","theme":"plum"}})");

  CHECK(first.change("theme=light"));
  CHECK(!second.change("star.ghosts=1\nx=4"));
  CHECK(!second.change("../file=2"));
  CHECK(!second.change("key=value\""));
  CHECK(!first.change("=1"));
  CHECK(!first.change("key=" + std::string(97, 'a')));
  CHECK(second.change("star.ghosts="));
  CHECK(first.snapshot() == R"({"preferences":{"theme":"light"}})");

  std::ofstream(path / "preferences", std::ios::app) << "invalid=\"}}\"\nok=1\n";
  CHECK(first.snapshot() == R"({"preferences":{"ok":"1","theme":"light"}})");
  std::filesystem::remove_all(path);
}
