#pragma once

#include "knf/patch/patch.hpp"

namespace knf::player {

constexpr unsigned input_count = std::size(ids::inputs);

struct envelope_time {
  double age{}, gate{};
};

struct part_trigger {
  const control_values& amp;
  double gate;
  envelope_time local;
};

struct modulation_frame {
  envelope_time key;
  std::array<double, input_count + limits::modulators> values{};

  double& input(node_id id) noexcept {
    return values[id - ids::inputs[0]];
  }

  double& custom(unsigned index) noexcept {
    return values[input_count + index];
  }
};

// newest first. a release can still be sounding after a different key takes over.
struct shared_controls {
  const modulation_frame* last{};
  const modulation_frame* held{};
  std::array<const modulation_frame*, limits::voices> sounding{};
  unsigned count{};
};

// every connection stores offsets into a note's frame. the graph is unchanged
// when the user adjusts depth, edits a curve or switches articulation.
class target {
  struct input {
    const modulation_frame* note;
    const envelope_time* part{};
    const shared_controls* chord{};
  };

  struct connection {
    const module_spec* route;
    const module_spec* source;
    const module_spec* via_source;
    unsigned from, via;
    bool bipolar;

    double amount(stroke, input) const noexcept;
  };

  struct group {
    const port_info* port;
    std::vector<connection> incoming;

    void apply(control_values&, stroke, input) const noexcept;
    bool timing() const noexcept;
  };

  const module_spec* module;
  std::vector<group> groups;
  control_values adjusted{};

  module_view evaluate(stroke, input) noexcept;

public:
  explicit target(const module_spec& spec) : module(&spec) {}

  const module_spec& spec() const noexcept {
    return *module;
  }

  bool connect(const route&, std::span<const module_spec> modulators);

  // the view remains valid until the next read of this destination.
  module_view read(
      stroke scope, const modulation_frame* note, const envelope_time* part = nullptr
  ) noexcept {
    return evaluate(scope, {note, part});
  }

  module_view read(const shared_controls& chord) noexcept {
    return evaluate(stroke::shared, {chord.last, nullptr, &chord});
  }

  part_trigger trigger(stroke, const modulation_frame&) noexcept;

  void visit(const control_values& values, auto&& emit) const noexcept {
    const auto fields = ports(module->kind);
    for (const auto& group : groups) {
      emit(module->id, unsigned(group.port - fields.data()), values.*group.port->field);
    }
  }
};

} // namespace knf::player
