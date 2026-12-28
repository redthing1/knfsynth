#include "check.hpp"
#include "host/editor/view.hpp"
#include "host/native/library.hpp"

#include <iostream>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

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
  }
}
