#include "document/document.hpp"
#include "check.hpp"

#include <algorithm>
#include <charconv>
#include <iostream>

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

using namespace knf;

namespace {
unsigned argument(std::string_view text) {
  unsigned n{};
  const auto last = text.data() + text.size();
  const auto result = std::from_chars(text.data(), last, n);
  CHECK(result.ec == std::errc{} && result.ptr == last && n);
  return n;
}
} // namespace

// a fresh process has no editor, factory library or previous recording pool.
int main(int argc, char** argv) {
  CHECK(argc == 4);
  const auto rate = argument(argv[1]);
  const auto block = argument(argv[2]);
  const auto count = argument(argv[3]);
#ifdef _WIN32
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
#endif
  player::instrument engine(rate);
  {
    const std::string data(std::istreambuf_iterator<char>{std::cin}, {});
    auto file = document::open(data);
    if (file.error) {
      std::cerr << file.error << '\n';
      return 1;
    }
    CHECK(file.sound && file.active < file.sides);
    engine.install(std::move(file.sound), true);
  }
  engine.loop(true);

  std::vector<float> left(count), right(count);
  for (unsigned i = 0; i < count; i += block) {
    const auto n = std::min(block, count - i);
    engine.render({left.data() + i, n}, {right.data() + i, n});
  }
  for (const auto* channel : {left.data(), right.data()}) {
    std::cout.write(reinterpret_cast<const char*>(channel), count * sizeof(float));
  }
  CHECK(std::cout.good());
}
