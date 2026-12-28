#include "host.hpp"

#include <array>
#include <filesystem>
#include <fstream>
#include <vector>

#ifdef _WIN32
#define NOMINMAX
#include <windows.h>
#else
#include <dlfcn.h>
#endif

namespace {
const void* CLAP_ABI none(const clap_host_t*, const char*) {
  return nullptr;
}

void CLAP_ABI ignore(const clap_host_t*) {}

const clap_host_t host{
    CLAP_VERSION, nullptr, "KNF tests", "KNF", "", "1", none, ignore, ignore, ignore
};

struct entry_point {
#ifdef _WIN32
  HMODULE handle{};
#else
  void* handle{};
#endif
  const clap_plugin_entry_t* api{};

  explicit entry_point(const char* path) {
#ifdef _WIN32
    handle = LoadLibraryW(std::filesystem::path(path).c_str());
    CHECK(handle);
    api = reinterpret_cast<const clap_plugin_entry_t*>(GetProcAddress(handle, "clap_entry"));
#else
    handle = dlopen(path, RTLD_NOW | RTLD_LOCAL);
    if (!handle) {
      std::fprintf(stderr, "%s\n", dlerror());
    }
    CHECK(handle);
    api = static_cast<const clap_plugin_entry_t*>(dlsym(handle, "clap_entry"));
#endif
    CHECK(api && clap_version_is_compatible(api->clap_version));
    CHECK(api->init(path));
  }

  ~entry_point() {
    api->deinit();
#ifdef _WIN32
    FreeLibrary(handle);
#else
    dlclose(handle);
#endif
  }
};

struct preset {
  std::string name, key, id;
};

using receiver = clap_preset_discovery_metadata_receiver_t;
using indexer = clap_preset_discovery_indexer_t;

std::vector<preset> discover(const clap_plugin_entry_t& entry) {
  auto* factory = static_cast<const clap_preset_discovery_factory_t*>(
      entry.get_factory(CLAP_PRESET_DISCOVERY_FACTORY_ID)
  );
  CHECK(factory && factory->count(factory) == 1);
  auto* desc = factory->get_descriptor(factory, 0);
  CHECK(desc);

  bool advertised = false;
  indexer owner{};
  owner.clap_version = CLAP_VERSION;
  owner.name = "KNF tests";
  owner.indexer_data = &advertised;
  owner.declare_location = [](const indexer* self,
                              const clap_preset_discovery_location_t* location) {
    CHECK(location->kind == CLAP_PRESET_DISCOVERY_LOCATION_PLUGIN && !location->location);
    *static_cast<bool*>(self->indexer_data) = true;
    return true;
  };
  auto* source = factory->create(factory, &owner, desc->id);
  CHECK(source && source->init(source) && advertised);

  std::vector<preset> found;
  receiver sink{};
  sink.receiver_data = &found;
  sink.begin_preset = [](const receiver* self, const char* title, const char* key) {
    CHECK(title && *title && key && *key);
    static_cast<std::vector<preset>*>(self->receiver_data)->push_back({title, key, {}});
    return true;
  };
  sink.add_plugin_id = [](const receiver* self, const clap_universal_plugin_id_t* id) {
    CHECK(std::string_view(id->abi) == "clap");
    auto& data = *static_cast<std::vector<preset>*>(self->receiver_data);
    CHECK(!data.empty() && data.back().id.empty());
    data.back().id = id->id;
  };
  CHECK(source->get_metadata(source, CLAP_PRESET_DISCOVERY_LOCATION_PLUGIN, nullptr, &sink));
  source->destroy(source);
  return found;
}

void ports(const clap_plugin_t* plugin) {
  const auto& audio = extension<clap_plugin_audio_ports_t>(plugin, CLAP_EXT_AUDIO_PORTS);
  clap_audio_port_info_t out{};
  CHECK(audio.count(plugin, false) == 1 && !audio.count(plugin, true));
  CHECK(audio.get(plugin, 0, false, &out) && out.channel_count == 2);

  const auto& notes = extension<clap_plugin_note_ports_t>(plugin, CLAP_EXT_NOTE_PORTS);
  clap_note_port_info_t in{};
  CHECK(notes.count(plugin, true) == 1 && !notes.count(plugin, false));
  CHECK(notes.get(plugin, 0, true, &in));
  CHECK(
      (in.supported_dialects & CLAP_NOTE_DIALECT_MIDI) &&
      (in.supported_dialects & CLAP_NOTE_DIALECT_CLAP)
  );
}
} // namespace

int main(int argc, char** argv) {
  CHECK(argc == 2);
  entry_point entry(argv[1]);
  auto* factory =
      static_cast<const clap_plugin_factory_t*>(entry.api->get_factory(CLAP_PLUGIN_FACTORY_ID));
  std::array<const clap_plugin_t*, 2> instances{};
  CHECK(factory && factory->get_plugin_count(factory) == instances.size());
  CHECK(!factory->create_plugin(factory, &host, "unknown"));

  for (unsigned i = 0; i < instances.size(); ++i) {
    const auto* d = factory->get_plugin_descriptor(factory, i);
    CHECK(d);
    auto* plugin = factory->create_plugin(factory, &host, d->id);
    CHECK(plugin && plugin->init(plugin));
    ports(plugin);
#ifdef KNF_EDITOR
    const auto& gui = extension<clap_plugin_gui_t>(plugin, CLAP_EXT_GUI);
    const char* api{};
    bool floating{};
    CHECK(gui.get_preferred_api(plugin, &api, &floating));
    CHECK(!floating && gui.is_api_supported(plugin, api, false));
#ifdef _WIN32
    CHECK(std::string_view(api) == CLAP_WINDOW_API_WIN32);
#endif
#endif
    instances[i] = plugin;
  }

  for (const auto& sound : discover(*entry.api)) {
    bool found = false;
    for (const auto* plugin : instances) {
      const auto& loader = extension<clap_plugin_preset_load_t>(plugin, CLAP_EXT_PRESET_LOAD);
      bool matches = sound.id == plugin->desc->id;
      CHECK(
          loader.from_location(
              plugin, CLAP_PRESET_DISCOVERY_LOCATION_PLUGIN, nullptr, sound.key.c_str()
          ) == matches
      );
      if (matches) {
        found = true;
        std::ofstream(sound.key + ".factory", std::ios::binary) << save(plugin);
      }
    }
    CHECK(found);
  }

  for (const auto* plugin : instances) {
    const std::string name = plugin->desc->name;
    const auto path = std::filesystem::absolute(name + ".knf.json");
    const auto& loader = extension<clap_plugin_preset_load_t>(plugin, CLAP_EXT_PRESET_LOAD);
    const auto utf8 = path.u8string();
    CHECK(loader.from_location(
        plugin,
        CLAP_PRESET_DISCOVERY_LOCATION_FILE,
        reinterpret_cast<const char*>(utf8.c_str()),
        nullptr
    ));
    const auto before = save(plugin);
    if (name == "KNF Drum") {
      const auto& names = extension<clap_plugin_note_name_t>(plugin, CLAP_EXT_NOTE_NAME);
      std::ofstream labels(name + ".keys", std::ios::binary);
      const auto count = names.count(plugin);
      clap_note_name_t note{};
      for (uint32_t i = 0; i < count; ++i) {
        CHECK(names.get(plugin, i, &note));
        CHECK(note.port == 0 && note.channel == -1);
        labels << note.key << '\t' << note.name << '\n';
      }
      CHECK(!names.get(plugin, count, &note));
    }
    CHECK(!restore(plugin, "{"));
    CHECK(save(plugin) == before);
    play(plugin, name);
    const auto after = save(plugin);
    CHECK(after != before);
    CHECK(restore(plugin, before) && save(plugin) == before);
    CHECK(restore(plugin, after) && save(plugin) == after);
    std::ofstream(name + ".state", std::ios::binary) << after;
  }
  for (auto* plugin : instances) {
    plugin->destroy(plugin);
  }
}
