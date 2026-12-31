#pragma once

#include "document/json.hpp"

#include <set>

namespace knf::document::detail {
std::string convert_layout(value root);
module_kind kind_of(value item);
bool asset_name(value id);

void read_recordings(
    reader&, value, recordings&, bool samples, const recordings* prior = nullptr
);

struct assets {
  const recordings& available;
  std::set<text> referenced;
  std::span<const drawing_data> drawings{};
  const table_cache* previous{};
  cycle_rows cycles{};
  bool parked_outlets_only{};

  recording_ptr resolve(reader&, value);
};

std::vector<held_value> read_holds(reader&, value, node_id serial = limits::serial);
drawing_data drawing(reader&, module_kind, value, assets&);
wavetable::cycle read_cycle(reader&, value);
wavetable::preparation cycles(
    reader&, value, const drawing_data* previous, cycle_rows sources = {}
);
const char* read_tables(value, assets&, drawing_cache&);

struct setting {
  node_id pad;
  stroke scope;
  text key;
  value data;
};

using overrides = std::map<node_id, std::vector<setting>>;

// the index is scoped to a single side. parked models share their live slot id,
// but their local exceptions and connections stay private until recalled.
class side : public reader {
  struct slot {
    module_kind kind;
    node_id pad;
    value data;
    node_id part{};

    std::string name() const {
      return std::string(string(get(data, "name")));
    }
  };

  assets* media{};
  node_id serial{limits::serial};
  std::map<node_id, slot> slots;
  std::set<std::pair<node_id, unsigned>> assigned;
  std::set<node_id> identities;
  std::set<node_id> pads;
  overrides local;
  std::vector<std::pair<node_id, value>> saved;

  side() = default;
  node_id id(text);
  node_id reference(value, bool optional = false);
  std::optional<node_id> outlet(value);
  node_id pad_id(value);
  void views(value);
  void read_local(value, overrides&);
  drawing_data material(const module_spec&, stroke, value);
  void apply(module_spec&, node_id, overrides&, bool inherit_release);
  void settings(value, module_spec&, node_id, overrides&);
  module_spec module(value, node_id pad = 0, node_id owner = 0);
  module_spec member(value, const part*);
  void variants(node_id, value, const patch&, const player::modulation_plan&);
  void connection(value, route&, module_kind);

  void read_pads(value, patch&);
  void inserts(value, patch&, unsigned limit, part* owner = nullptr);
  void layers(value, patch&);
  void modulations(value, patch&);
  void graph(value, patch&, assignments*);
  void automation(value, assignments*);

public:
  explicit side(assets& media) : media(&media) {}

  static bool edit(value, std::span<const player::edit>, bool& changed);
  void notes(value, phrase&);
  std::unique_ptr<player::program> read(
      value, bool playing, result* = nullptr, double rate = dsp::maximum_rate
  );
};

const char* read_phrase(value, phrase&);
} // namespace knf::document::detail
