#pragma once

#include "knf/player/instrument.hpp"

#include <string>

namespace knf::document {

using recordings = std::map<std::string, recording_ptr, std::less<>>;

using table_cache = std::map<std::pair<node_id, stroke>, drawing_data>;

using cycle_rows = std::span<const wavetable::cycle* const>;

struct editor_material {
  const table_cache* previous{};
  std::span<const drawing_data> supplied{};
  cycle_rows cycles{};
  const recordings* samples{};
};

struct automation_slot {
  node_id id{};
  module_kind kind{};
  const port_info* field{};
  std::string name, part;
};

using assignments = std::array<automation_slot, limits::macro_slots>;

struct pad_name {
  int key;
  std::string name;
};

// the host keeps the original bytes for recall. the player takes just the selected
// graph and retains its material independently of the input and the reader.
struct result {
  std::unique_ptr<player::program> sound;
  const char* error{};
  unsigned active{};
  unsigned sides{};
  assignments automation{};
  bool drum{};
  std::vector<pad_name> pads{};
};

result open(
    std::string_view file, recordings* collected = nullptr, editor_material material = {}
);

// editor snapshots may borrow the current document's immutable recordings.
// only full documents cross file and project boundaries.
result snapshot(
    std::string_view file, const recordings& media, bool play, editor_material material = {}
);
std::string recording_rows(std::string_view file);

// write host edits into a previously opened file. keep the other side,
// recordings, drawings and editor state, including fields the host never sees.
std::string update(
    std::string_view file,
    std::span<const player::edit> edits,
    std::string_view rows = {},
    std::string_view view = {},
    std::size_t reserved = 0
);

const char* validate(
    std::string_view file, recordings* collected = nullptr, std::string* converted = nullptr
);
const char* collect(std::string_view list, recordings&);
drawing_data read_drawing(module_kind, std::string_view, const recordings& = {});

// before independent curves, key-up followed the decay up to a fixed ceiling.
double inherited_release(double decay) noexcept;

// a live editor has already collected its samples. edits name the same nodes,
// drawings and recordings as the full file, without retransmitting the pcm.
struct drawing_batch {
  static constexpr unsigned limit = 3 * limits::parts * limits::chain;

  struct task {
    std::size_t index;
    wavetable::preparation wave;
  };

  std::vector<drawing_data> entries;
  std::vector<task> work;

  bool advance(unsigned budget);
  void finish();
};

struct drawing_cache {
  std::vector<drawing_data> current;
  drawing_batch pending;
  bool invalid{};
};

void stage_drawings(std::string_view batch, const recordings& media, drawing_cache&);

// Decoding owns the patch independently of the packet. The worklet can
// prepare its voices later, while the previous instrument keeps playing.
struct draft {
  patch sound;
  pattern preview;

  const char* decode(std::string_view, const recordings&, drawing_cache&);
  const char* prepare(std::unique_ptr<player::program>&, double rate = dsp::maximum_rate);
  const char* validate();
};

const char* read_phrase(std::string_view, phrase&);
bool stage_edit(
    drawing_batch&,
    const player::instrument&,
    node_id,
    stroke,
    std::string_view,
    const recordings&
);

} // namespace knf::document
