#include "host/editor/view.hpp"
#include "host/editor/preferences.hpp"
#include "knf/patch/catalog.hpp"

#include <charconv>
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

view::view(receiver callback) : receive(std::move(callback)) {}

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
