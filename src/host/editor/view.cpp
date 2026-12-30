#include "host/editor/view.hpp"
#include "host/editor/preferences.hpp"
#include "host/native/library.hpp"
#include "knf/patch/catalog.hpp"
#include <yyjson.h>

#include <algorithm>
#include <cctype>
#include <charconv>
#include <cstdlib>
#include <utility>

namespace knf::host::editor {
namespace {
std::string midi_bytes(std::string_view hex) {
  if (hex.size() % 2 || hex.size() > limits::file_bytes) {
    return {};
  }
  std::string result(hex.size() / 2, '\0');
  for (auto& byte : result) {
    unsigned char value{};
    const auto end = hex.data() + 2;
    auto parsed = std::from_chars(hex.data(), end, value, 16);
    if (parsed.ec != std::errc{} || parsed.ptr != end) {
      return {};
    }
    byte = static_cast<char>(value);
    hex.remove_prefix(2);
  }
  return result;
}
} // namespace

bool patch_filename(std::string_view path) noexcept {
  const auto dot = path.rfind('.');
  if (dot == path.npos) {
    return false;
  }
  const auto ext = path.substr(dot);
  const auto lower = [](unsigned char c) { return std::tolower(c); };
  return std::ranges::equal(ext, std::string_view(".json"), {}, lower) ||
         std::ranges::equal(ext, std::string_view(".knf"), {}, lower);
}

view::view(receiver callback) : receive(std::move(callback)) {}

bool view::drop_patch(const char* path) noexcept try {
  // Only the system drop callbacks supply paths. Keep the file as text until
  // the editor can run the same open and device checks as the file picker.
  const auto bytes = read_patch(path);
  std::unique_ptr<yyjson_mut_doc, decltype(&yyjson_mut_doc_free)> doc(
      yyjson_mut_doc_new(nullptr), yyjson_mut_doc_free
  );
  auto* root = yyjson_mut_obj(doc.get());
  yyjson_mut_doc_set_root(doc.get(), root);
  if (!bytes.empty() &&
      yyjson_mut_obj_add_strn(doc.get(), root, "patchDrop", bytes.data(), bytes.size())) {
    std::unique_ptr<char, decltype(&std::free)> packet(
        yyjson_mut_write(doc.get(), YYJSON_WRITE_NOFLAG, nullptr), &std::free
    );
    if (packet) {
      pending_drop = packet.get();
      return true;
    }
  }
  pending_drop = R"({"error":"Could not read KNF patch"})";
  return false;
} catch (...) {

  // Never unwind through a system drag callback.
  return false;
}

void view::terminated() noexcept try {
  // release editor input immediately, even if loading a new page fails.
  receive("detached");
  if (!recovering) {
    recovering = true;
    load();
  }
} catch (...) {

  // the next window can still open the document owned by the host.
}

void view::message(std::string_view packet) noexcept try {
  if (packet == "preferences") {
    auto data = user_preferences().snapshot();
    if (!data.empty()) {
      reply(data);
    }
    return;
  }
  constexpr std::string_view change = "preference\n";
  if (packet.starts_with(change)) {
    if (!user_preferences().change(packet.substr(change.size()))) {
      reply(R"({"error":"Preferences could not be saved"})");
    }
    return;
  }
  if (packet == "poll") {
    recovering = false;
    // Polling begins only once the initial host document is installed.
    if (!pending_drop.empty()) {
      reply(std::exchange(pending_drop, {}));
    }
  }
  if (packet.starts_with("save\n")) {
    packet.remove_prefix(5);
    const auto end = packet.find('\n');
    if (end == std::string_view::npos || end > 255) {
      return;
    }
    const auto name = packet.substr(0, end);
    const auto text = packet.substr(end + 1);
    if (name.find_first_of("/\\:") != std::string_view::npos) {
      return;
    }
    if (name.ends_with(".knf.json") && text.size() <= limits::file_bytes) {
      save(std::string(name), std::string(text));
    } else if (name.ends_with(".mid")) {
      auto bytes = midi_bytes(text);
      if (bytes.starts_with("MThd")) {
        save(std::string(name), std::move(bytes));
      }
    }
    return;
  }
  auto data = receive(packet);
  if (!data.empty()) {
    reply(data);
  }
} catch (...) {

  // never unwind through a system window callback.
}
} // namespace knf::host::editor
