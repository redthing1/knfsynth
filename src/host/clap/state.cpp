
#include "host/clap/plugin.hpp"

#include <filesystem>
#include <fstream>

namespace knf::clap {
void instance::rescan() const noexcept {
  if (auto* params = extension<clap_host_params_t>(CLAP_EXT_PARAMS)) {
    params->rescan(
        host, CLAP_PARAM_RESCAN_INFO | CLAP_PARAM_RESCAN_TEXT | CLAP_PARAM_RESCAN_VALUES
    );
  }
  if (kind == device::drum) {
    if (auto* names = extension<clap_host_note_name_t>(CLAP_EXT_NOTE_NAME)) {
      names->changed(host);
    }
  }
}

namespace {

bool replace(instance& plugin, std::string file) {
  if (!plugin.session.load(std::move(file))) {
    return false;
  }
  plugin.rescan();
  return true;
}

bool CLAP_ABI save(const clap_plugin_t* self, const clap_ostream_t* stream) noexcept try {
  if (!stream || !stream->write) {
    return false;
  }
  const auto bytes = get(self).session.current().save();
  if (bytes.empty()) {
    return false;
  }

  std::string_view rest = bytes;
  while (!rest.empty()) {
    const auto n = stream->write(stream, rest.data(), rest.size());
    if (n <= 0 || uint64_t(n) > rest.size()) {
      return false;
    }
    rest.remove_prefix(std::size_t(n));
  }
  return true;
} catch (...) {

  return false;
}

bool CLAP_ABI load(const clap_plugin_t* self, const clap_istream_t* stream) noexcept try {
  if (!stream || !stream->read) {
    return false;
  }
  std::string file;
  std::array<char, 16384> block;
  while (true) {
    const auto n = stream->read(stream, block.data(), block.size());
    if (n == 0) {
      break;
    }
    if (n < 0 || uint64_t(n) > block.size() || file.size() + n > limits::file_bytes) {
      return false;
    }
    file.append(block.data(), std::size_t(n));
  }
  return replace(get(self), std::move(file));
} catch (...) {

  return false;
}

std::string read_file(const char* location) {
  if (!location || !*location) {
    return {};
  }
  const std::filesystem::path path(
      std::u8string_view{reinterpret_cast<const char8_t*>(location)}
  );
  std::ifstream input(path, std::ios::binary | std::ios::ate);
  const std::streamoff length = input.tellg();
  if (length <= 0 || length > limits::file_bytes) {
    return {};
  }
  std::string bytes(std::size_t(length), '\0');
  if (!input.seekg(0).read(bytes.data(), length)) {
    return {};
  }
  return bytes;
}

bool CLAP_ABI from_location(
    const clap_plugin_t* self, uint32_t kind, const char* location, const char* key
) noexcept try {
  auto& plugin = get(self);
  std::string file;
  if (kind == CLAP_PRESET_DISCOVERY_LOCATION_PLUGIN && !location && key) {
    for (const auto& preset : host::library()) {
      if (preset.kind == plugin.kind && std::string_view(key) == preset.key) {
        file = preset.file;
        break;
      }
    }
  } else if (kind == CLAP_PRESET_DISCOVERY_LOCATION_FILE && !key) {
    file = read_file(location);
  }
  const auto* notify = plugin.extension<clap_host_preset_load_t>(CLAP_EXT_PRESET_LOAD);
  if (file.empty() || !replace(plugin, std::move(file))) {
    if (notify && notify->on_error) {
      notify->on_error(
          plugin.host, kind, location, key, 0, "Choose a valid patch for this instrument"
      );
    }
    return false;
  }
  if (notify && notify->loaded) {
    notify->loaded(plugin.host, kind, location, key);
  }
  return true;
} catch (...) {

  return false;
}

} // namespace

const clap_plugin_state_t state{save, load};
const clap_plugin_preset_load_t preset_load{from_location};
} // namespace knf::clap
