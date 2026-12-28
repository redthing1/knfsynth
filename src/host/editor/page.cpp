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
} // namespace

std::string page() {
  const auto bank = library_script();
  std::string html;
  html.reserve(sizeof(layout) + sizeof(engine) + bank.size());

  // packaging checks the order of the slots before we embed the layout.
  std::string_view remaining{reinterpret_cast<const char*>(layout), sizeof(layout)};
  auto until = [&](std::string_view slot) {
    const auto offset = remaining.find(slot);
    html.append(remaining.substr(0, offset));
    remaining.remove_prefix(offset + slot.size());
  };

  until("@knf-engine@");
  html.append(reinterpret_cast<const char*>(engine), sizeof(engine));
  until("@knf-library@");
  html.append(bank);
  html.append(remaining);
  return html;
}
} // namespace knf::host::editor
