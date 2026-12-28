#pragma once

#include "host/native/library.hpp"
#include "host/native/session.hpp"
#include <clap/clap.h>
#ifdef KNF_EDITOR
#include "host/clap/gui.hpp"
#endif

namespace knf::clap {
using host::device;

struct instance {
  clap_plugin_t api;
  const clap_host_t* host;
  device kind;
  host::session session;
#ifdef KNF_EDITOR
  editor_state ui{session};
#endif

  instance(const clap_host_t*, device) noexcept;
  void rescan() const noexcept;

  template <class Extension> const Extension* extension(const char* name) const noexcept {
    return static_cast<const Extension*>(host->get_extension(host, name));
  }
};

inline instance& get(const clap_plugin_t* plugin) noexcept {
  return *static_cast<instance*>(plugin->plugin_data);
}

const clap_plugin_descriptor_t& descriptor(device) noexcept;
clap_process_status CLAP_ABI process(const clap_plugin_t*, const clap_process_t*) noexcept;
void CLAP_ABI
flush(const clap_plugin_t*, const clap_input_events_t*, const clap_output_events_t*) noexcept;

extern const clap_plugin_audio_ports_t audio_ports;
extern const clap_plugin_note_ports_t note_ports;
extern const clap_plugin_params_t parameters;
extern const clap_plugin_state_t state;
extern const clap_plugin_preset_load_t preset_load;
extern const clap_preset_discovery_factory_t discovery;
} // namespace knf::clap
