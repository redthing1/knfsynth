#include "host/clap/plugin.hpp"

#include <new>

namespace knf::clap {
namespace {
using provider = clap_preset_discovery_provider_t;
using indexer = clap_preset_discovery_indexer_t;
using factory = clap_preset_discovery_factory_t;
constexpr clap_preset_discovery_provider_descriptor_t bank{
    CLAP_VERSION, KNF_IDENTIFIER ".factory", "KNF", "KNF"
};
constexpr clap_preset_discovery_location_t location{
    CLAP_PRESET_DISCOVERY_IS_FACTORY_CONTENT,
    bank.name,
    CLAP_PRESET_DISCOVERY_LOCATION_PLUGIN,
    nullptr
};

bool CLAP_ABI initialize(const provider* self) noexcept {
  auto* host = static_cast<const indexer*>(self->provider_data);
  return host->declare_location && host->declare_location(host, &location);
}

void CLAP_ABI destroy(const provider* self) noexcept {
  delete self;
}

bool CLAP_ABI metadata(
    const provider*,
    uint32_t kind,
    const char* path,
    const clap_preset_discovery_metadata_receiver_t* receiver
) noexcept {
  if (kind != location.kind || path || !receiver || !receiver->begin_preset ||
      !receiver->add_plugin_id) {
    return false;
  }
  for (const auto& sound : host::library()) {
    if (!receiver->begin_preset(receiver, sound.title, sound.key)) {
      return false;
    }
    const clap_universal_plugin_id_t id{"clap", descriptor(sound.kind).id};
    receiver->add_plugin_id(receiver, &id);
    if (receiver->set_flags) {
      receiver->set_flags(receiver, location.flags);
    }
    if (receiver->add_feature && *sound.category) {
      receiver->add_feature(receiver, sound.category);
    }
  }
  return true;
}

const void* CLAP_ABI extension(const provider*, const char*) noexcept {
  return nullptr;
}

uint32_t CLAP_ABI count(const factory*) noexcept {
  return 1;
}

const clap_preset_discovery_provider_descriptor_t* CLAP_ABI
describe(const factory*, uint32_t index) noexcept {
  return index == 0 ? &bank : nullptr;
}

const provider* CLAP_ABI create(const factory*, const indexer* owner, const char* id) noexcept {
  if (!owner || !id || std::string_view(id) != bank.id ||
      !clap_version_is_compatible(owner->clap_version)) {
    return nullptr;
  }
  return new (std::nothrow)
      provider{&bank, const_cast<indexer*>(owner), initialize, destroy, metadata, extension};
}
} // namespace

const clap_preset_discovery_factory_t discovery{count, describe, create};
} // namespace knf::clap
