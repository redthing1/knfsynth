#pragma once

#include "knf/patch/module.hpp"

#include <algorithm>
#include <optional>
#include <utility>

namespace knf {

struct audio_wire {
  module_spec settings{module_kind::wire};
  node_id from{}, to{};
  std::optional<node_id> mod_tap{}; // absent follows the end, zero takes the raw signal
  bool audio_only{};                // the outlet stays with its family across source exchanges

  bool accepts(module_kind kind) const noexcept {
    return audio_only ? is_audio_driver(kind) : is_oscillator(kind);
  }
};

// a mixer holds paths. each path holds its own insert chain.
struct insert_stage {
  module_spec module;
  std::vector<insert_stage> children;
  node_id driver{}; // audio from a source in the same part, before level and pan
  std::optional<node_id> mod_tap{};
  bool parked_output{}; // keep assignments dormant while another effect occupies the slot

  explicit insert_stage(module_spec spec) : module(std::move(spec)) {}
};

using insert_chain = std::vector<insert_stage>;

struct generator {
  module_spec module;
  node_id output{};  // the audible signal can take a different path before the amp
  node_id follows{}; // zero tunes from the played note
  std::optional<node_id> band_output{}; // absent follows output, zero goes straight to the amp
  node_id trigger_from{};
  std::vector<module_kind> variants{};
  insert_chain mod_fx{}; // shared by audio-rate consumers, before level and pan

  bool can_be(auto predicate) const {
    return predicate(module.kind()) || std::ranges::any_of(variants, predicate);
  }

  bool can_be(module_kind kind) const {
    return can_be([kind](module_kind k) { return k == kind; });
  }

  // resolve the saved identity once, when wiring the part. the result is
  // the number of processors to run before handing off this signal.
  std::optional<unsigned> mod_stop(std::optional<node_id> tap) const noexcept {
    if (!tap) {
      return unsigned(mod_fx.size());
    }
    if (!*tap) {
      return 0;
    }
    for (unsigned i = 0; i < mod_fx.size(); ++i) {
      if (mod_fx[i].module.id == *tap) {
        return i + 1;
      }
    }
    return std::nullopt;
  }
};

struct group_send {
  module_spec settings;
  node_id to;
  node_id from{}; // zero takes the whole part after its inserts
  source_port outlet{source_port::full};
};

struct part {
  module_spec settings{module_kind::part};
  module_spec amp{module_kind::amp};
  node_id pad{};
  node_id rule{};
  node_id output{}; // zero goes straight to the common inserts
  std::vector<generator> sources;
  std::vector<audio_wire> wires;
  std::vector<group_send> sends;
  insert_chain inserts;
  unsigned pre_amp{}; // top-level inserts before the envelope, excluding source groups

  // Part, pad and full instrument all tap the signal before shared effects.
  bool in_mix(node_id id) const noexcept {
    return id && (id == settings.id || id == pad || id == ids::main);
  }
};

enum class choke_mode { both, send, receive };

struct pad {
  module_spec settings{module_kind::pad};
  int key{};
  node_id choke{};
  choke_mode direction{choke_mode::both};

  bool cuts(const pad& other) const noexcept {
    return choke && choke == other.choke && direction != choke_mode::receive &&
           other.direction != choke_mode::send;
  }
};

struct route {
  module_spec settings{module_kind::route};
  node_id from{}, via{}, to{};
  unsigned port{};
};

struct mix_listener {
  node_id listener{}, source{}; // zero keeps an external detector connected to silence
};

struct patch {
  std::vector<part> parts;
  std::vector<pad> pads;
  std::vector<module_spec> modulators;
  std::vector<mix_listener> listeners;
  std::vector<route> routes;
  insert_chain inserts;
  module_spec output{module_kind::main, ids::main};
};
} // namespace knf
