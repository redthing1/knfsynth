
#include "host/clap/plugin.hpp"
#include <new>

namespace knf::clap {
namespace {
constexpr const char* melodic[] = {
    CLAP_PLUGIN_FEATURE_INSTRUMENT,
    CLAP_PLUGIN_FEATURE_SYNTHESIZER,
    CLAP_PLUGIN_FEATURE_STEREO,
    nullptr
};
constexpr const char* percussion[] = {
    CLAP_PLUGIN_FEATURE_INSTRUMENT,
    CLAP_PLUGIN_FEATURE_DRUM_MACHINE,
    CLAP_PLUGIN_FEATURE_STEREO,
    nullptr
};
constexpr clap_plugin_descriptor_t voice{
    CLAP_VERSION,
    KNF_IDENTIFIER ".voice",
    "KNF Voice",
    "KNF",
    "",
    "",
    "",
    KNF_VERSION,
    "Polyphonic modular synthesizer",
    melodic
};
constexpr clap_plugin_descriptor_t drum{
    CLAP_VERSION,
    KNF_IDENTIFIER ".drum",
    "KNF Drum",
    "KNF",
    "",
    "",
    "",
    KNF_VERSION,
    "Modular percussion instrument",
    percussion
};
constexpr device instruments[]{device::voice, device::drum};

bool CLAP_ABI init(const clap_plugin_t* self) noexcept try {
  auto& plugin = get(self);
  return plugin.session.load(host::initial_patch(plugin.kind));
} catch (...) {

  return false;
}

void CLAP_ABI destroy(const clap_plugin_t* self) noexcept {
  delete &get(self);
}

bool CLAP_ABI
activate(const clap_plugin_t* self, double rate, uint32_t min, uint32_t max) noexcept try {
  if (!min || min > max) {
    return false;
  }
  auto& plugin = get(self);
  player::note_listener* listener = nullptr;
#ifdef KNF_EDITOR
  listener = plugin.ui.link.listener();
  plugin.ui.rate = rate;
#endif
  return plugin.session.activate(rate, listener);
} catch (...) {

  return false;
}

void CLAP_ABI deactivate(const clap_plugin_t* self) noexcept {
  get(self).session.deactivate();
#ifdef KNF_EDITOR
  get(self).ui.rate = 0;
#endif
}

bool CLAP_ABI start(const clap_plugin_t*) noexcept {
  return true;
}

void CLAP_ABI stop(const clap_plugin_t*) noexcept {}

void CLAP_ABI main_thread(const clap_plugin_t*) noexcept {}

void CLAP_ABI reset(const clap_plugin_t* self) noexcept {
  get(self).session.begin_block().reset();
}

uint32_t CLAP_ABI pad_count(const clap_plugin_t* self) noexcept {
  return uint32_t(get(self).session.current().pads.size());
}

bool CLAP_ABI
pad_info(const clap_plugin_t* self, uint32_t index, clap_note_name_t* out) noexcept {
  const auto& pads = get(self).session.current().pads;
  if (!out || index >= pads.size()) {
    return false;
  }
  const auto& pad = pads[index];
  *out = {};
  pad.name.copy(out->name, sizeof(out->name) - 1);
  out->key = int16_t(pad.key);
  out->channel = -1;
  return true;
}

const clap_plugin_note_name_t note_names{pad_count, pad_info};

const void* CLAP_ABI extension(const clap_plugin_t* self, const char* name) noexcept {
  if (!name) {
    return nullptr;
  }
  std::string_view id{name};
#ifdef KNF_EDITOR
#if defined(__linux__)
  if (id == CLAP_EXT_POSIX_FD_SUPPORT) {
    return &descriptors;
  }
#endif
  if (id == CLAP_EXT_GUI) {
    return &gui;
  }
#endif
  if (id == CLAP_EXT_AUDIO_PORTS) {
    return &audio_ports;
  }
  if (id == CLAP_EXT_NOTE_PORTS) {
    return &note_ports;
  }
  if (id == CLAP_EXT_NOTE_NAME && get(self).kind == device::drum) {
    return &note_names;
  }
  if (id == CLAP_EXT_PARAMS) {
    return &parameters;
  }
  if (id == CLAP_EXT_STATE) {
    return &state;
  }
  if (id == CLAP_EXT_PRESET_LOAD) {
    return &preset_load;
  }
  return nullptr;
}

uint32_t CLAP_ABI count(const clap_plugin_factory_t*) noexcept {
  return std::size(instruments);
}

const clap_plugin_descriptor_t* CLAP_ABI
describe(const clap_plugin_factory_t*, uint32_t index) noexcept {
  return index < std::size(instruments) ? &descriptor(instruments[index]) : nullptr;
}

const clap_plugin_t* CLAP_ABI
create(const clap_plugin_factory_t*, const clap_host_t* host, const char* id) noexcept {
  if (!host || !id || !clap_version_is_compatible(host->clap_version)) {
    return nullptr;
  }
  for (auto kind : instruments) {
    if (std::string_view(id) == descriptor(kind).id) {
      auto* plugin = new (std::nothrow) instance(host, kind);
      return plugin ? &plugin->api : nullptr;
    }
  }
  return nullptr;
}

const clap_plugin_factory_t plugins{count, describe, create};

// the shared object has no mutable global initialization or teardown.
bool CLAP_ABI initialize(const char*) noexcept {
  return true;
}

void CLAP_ABI deinitialize() noexcept {}

const void* CLAP_ABI factory(const char* name) noexcept {
  if (!name) {
    return nullptr;
  }
  std::string_view id{name};
  if (id == CLAP_PLUGIN_FACTORY_ID) {
    return &plugins;
  }
  if (id == CLAP_PRESET_DISCOVERY_FACTORY_ID) {
    return &discovery;
  }
  return nullptr;
}
} // namespace

const clap_plugin_descriptor_t& descriptor(device kind) noexcept {
  return kind == device::voice ? voice : drum;
}

instance::instance(const clap_host_t* owner, device type) noexcept
    : api{&descriptor(type),
          this,
          init,
          destroy,
          activate,
          deactivate,
          start,
          stop,
          reset,
          process,
          knf::clap::extension,
          main_thread},
      host(owner), kind(type), session(type) {}
} // namespace knf::clap

extern "C" CLAP_EXPORT const clap_plugin_entry_t clap_entry{
    CLAP_VERSION, knf::clap::initialize, knf::clap::deinitialize, knf::clap::factory
};
