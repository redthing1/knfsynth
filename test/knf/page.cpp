#include "check.hpp"
#include "host/editor/view.hpp"
#include "host/native/library.hpp"

#include <filesystem>
#include <fstream>
#include <iostream>
#include <vector>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

namespace {
struct window final : knf::host::editor::view {
  std::vector<std::string> packets;

  window() : view([](auto) { return std::string{}; }) {}

  bool parent(uintptr_t) override {
    return true;
  }

  void resize(knf::host::editor::extent) override {}

  void show(bool) override {}

  void load() override {}

  void save(std::string, std::string) override {}

  void reply(const std::string& data) override {
    packets.push_back(data);
  }
};

void patch_drop() {
  using knf::host::editor::patch_filename;
  CHECK(patch_filename("A.KnF") && patch_filename("A.knf.JSON"));
  CHECK(!patch_filename("A.knf.wav") && !patch_filename("A.json/clip"));

  window editor;
  constexpr auto file = "Drop test.knf.json";
  CHECK(!std::filesystem::exists(file));
  std::ofstream(file, std::ios::binary) << "\xef\xbb\xbf{\"name\":\"A & B\"}\n";
  CHECK(editor.drop_patch(file));
  std::filesystem::remove(file);
  editor.message("ready");
  CHECK(editor.packets.empty());
  editor.message("poll");
  editor.message("poll");
  CHECK(editor.packets.size() == 1);
  CHECK(editor.packets[0] == R"({"patchDrop":"{\"name\":\"A & B\"}\n"})");

  CHECK(!editor.drop_patch(file));
  editor.message("poll");
  CHECK(editor.packets.back().find("Could not read") != std::string::npos);
}
} // namespace

int main(int argc, char** argv) {
  const auto page = knf::host::editor::page();
  CHECK(page.starts_with("<!doctype html>"));
  CHECK(page.find("@knf-") == std::string::npos);
  CHECK(page.find("data:font/ttf;base64,") != std::string::npos);
  CHECK(page.find("KNF.engine(") != std::string::npos);
  const auto bank = knf::host::library_script();
  CHECK(page.find(bank) != std::string::npos);
  CHECK(page.find(bank) == page.rfind(bank));

  if (argc == 2 && std::string_view(argv[1]) == "--print") {
#ifdef _WIN32
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    std::cout << page;
    CHECK(std::cout.good());
  } else {
    patch_drop();
  }
}
