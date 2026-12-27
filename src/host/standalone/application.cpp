#include "host/standalone/application.hpp"
#include "host/native/library.hpp"
#include <yyjson.h>

#include <charconv>
#include <cstdlib>
#include <fstream>

namespace knf::host::standalone {
namespace {
std::string read_patch(const std::filesystem::path& file) {
  if (file.empty()) {
    return initial_patch(device::voice);
  }

  std::ifstream stream(file, std::ios::binary | std::ios::ate);
  const auto size = stream.tellg();
  if (!stream || size <= 0 || size > std::streamoff(limits::file_bytes)) {
    return {};
  }
  std::string data(size_t(size), '\0');
  stream.seekg(0);
  if (!stream.read(data.data(), size)) {
    return {};
  }
  return data;
}
} // namespace

bool application::open(const std::filesystem::path& file) {
  auto bytes = read_patch(file);
  if (bytes.empty() || !session.open(std::move(bytes))) {
    return false;
  }
  // keep editing available if an audio device has not appeared yet.
  audio.start();
  return true;
}

bool application::attach(uintptr_t parent) {
  window = editor::view::create([this](std::string_view packet) { return receive(packet); });
  if (!window) {
    return false;
  }
  window->resize({});
  if (!window->parent(parent)) {
    return false;
  }
  window->show(true);
  return true;
}

std::string application::receive(std::string_view packet) {
  constexpr std::string_view prefix = "devices ";
  if (packet.starts_with(prefix)) {
    return devices(packet.substr(prefix.size()));
  }
  return session.message(packet, audio.online());
}

void application::check() noexcept try {
  const bool output = audio.online();
  const bool input = midi.online();
  audio.check();
  midi.check();
  if (output != audio.online() || input != midi.online()) {
    window->reply(report());
  }
} catch (...) {

  // let the next device check retry without unwinding through the window system.
}

std::string application::devices(std::string_view request) {
  if (request == "status") {
    return report();
  }
  if (request == "output") {
    return report(request, audio.outputs());
  }
  if (request == "input") {
    return report(request, midi.inputs());
  }
  if (request == "buffer") {
    return report(request, audio.buffer());
  }

  const auto split = request.find(' ');
  if (split == request.npos) {
    return report({}, {}, false);
  }
  const auto menu = request.substr(0, split);
  const auto end = request.data() + request.size();
  unsigned index{};
  const auto number = std::from_chars(request.data() + split + 1, end, index);
  bool ok = false;
  if (number.ec == std::errc{} && number.ptr == end) {
    if (menu == "output") {
      ok = audio.choose_output(index);
    } else if (menu == "input") {
      ok = midi.choose(index);
    } else if (menu == "buffer") {
      ok = audio.choose_buffer(index);
    }
  }
  return report({}, {}, ok);
}

std::string application::report(
    std::string_view menu, const port_list& options, bool ok
) const {
  std::unique_ptr<yyjson_mut_doc, decltype(&yyjson_mut_doc_free)> tree(
      yyjson_mut_doc_new(nullptr), yyjson_mut_doc_free
  );
  auto* doc = tree.get();
  auto* root = yyjson_mut_obj(doc);
  yyjson_mut_doc_set_root(doc, root);
  auto* state = yyjson_mut_obj_add_obj(doc, root, "devices");
  yyjson_mut_obj_add_bool(doc, state, "audio", audio.online());
  yyjson_mut_obj_add_bool(doc, state, "midi", midi.online());
  yyjson_mut_obj_add_uint(doc, state, "frames", audio.frames());
  yyjson_mut_obj_add_bool(doc, state, "ok", ok);
  if (!menu.empty()) {
    yyjson_mut_obj_add_strn(doc, state, "menu", menu.data(), menu.size());
    yyjson_mut_obj_add_uint(doc, state, "selected", options.selected);
    auto* list = yyjson_mut_obj_add_arr(doc, state, "names");
    for (const auto& name : options.names) {
      yyjson_mut_arr_add_strn(doc, list, name.data(), name.size());
    }
  }
  size_t length{};
  std::unique_ptr<char, decltype(&std::free)> result(
      yyjson_mut_write(
          doc, YYJSON_WRITE_ALLOW_INVALID_UNICODE | YYJSON_WRITE_ESCAPE_UNICODE, &length
      ),
      std::free
  );
  return result ? std::string(result.get(), length) : std::string{};
}
} // namespace knf::host::standalone
