#include "host/editor/view.hpp"
#include "host/native/library.hpp"

namespace knf::host::editor {
namespace {
constexpr unsigned char layout[]{
#include "embedded/editor.inc"
};
constexpr unsigned char engine[]{
#include "embedded/engine.inc"
};
constexpr unsigned char font[]{
#include "embedded/font.inc"
};

void append_font(std::string& html) {
  constexpr auto alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  unsigned buffer = 0;
  unsigned bits = 0;
  for (const auto byte : font) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      html += alphabet[(buffer >> bits) & 63];
    }
  }

  if (bits) {
    html += alphabet[(buffer << (6 - bits)) & 63];
    html += bits == 2 ? "==" : "=";
  }
}
} // namespace

std::string page() {
  const auto bank = library_script();
  std::string html;
  html.reserve(sizeof(layout) + sizeof(engine) + bank.size() + 4 * ((sizeof(font) + 2) / 3));

  // packaging checks the order of the three slots before we embed the layout.
  std::string_view remaining{reinterpret_cast<const char*>(layout), sizeof(layout)};
  auto until = [&](std::string_view slot) {
    const auto offset = remaining.find(slot);
    html.append(remaining.substr(0, offset));
    remaining.remove_prefix(offset + slot.size());
  };

  until("@knf-font@");
  append_font(html);
  until("@knf-engine@");
  html.append(reinterpret_cast<const char*>(engine), sizeof(engine));
  until("@knf-library@");
  html.append(bank);
  html.append(remaining);
  return html;
}
} // namespace knf::host::editor
