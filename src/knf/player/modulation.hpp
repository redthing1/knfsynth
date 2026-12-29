#pragma once

#include "knf/patch/patch.hpp"
#include "knf/player/timeline.hpp"
#include <bitset>

namespace knf::player {

constexpr unsigned input_count = std::size(ids::inputs);

struct envelope_time {
  double age{}, gate{};
  held_beats beats{};

  double sample(module_view shape) const noexcept;
};

// a part has its own clock. evaluate shared expressions once per part,
// even when a result reaches several controls by different paths.
struct part_clock : envelope_time {
  mutable std::bitset<limits::modulators> ready;
  mutable std::array<double, limits::modulators> values{};

  explicit part_clock(envelope_time time) noexcept : envelope_time(time) {}
};

struct part_trigger {
  const control_values& amp;
  double gate;
  part_clock local;
};

struct modulation_frame {
  envelope_time key;
  std::array<double, input_count + limits::modulators> values{};
  std::bitset<limits::modulators> held;

  double& input(node_id id) noexcept {
    return values[id - ids::inputs[0]];
  }

  double& custom(unsigned index) noexcept {
    return values[input_count + index];
  }
};

struct channel_controls {
  double pressure{}, wheel{}, bend{};

  void apply(modulation_frame& frame) const noexcept {
    frame.input(ids::pressure) = pressure;
    frame.input(ids::wheel) = wheel;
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
  friend struct modulation_plan;

  struct input {
    const modulation_frame* note;
    const part_clock* part{};
    const shared_controls* chord{};
  };

  struct connection {
    const module_spec* route;
    const target* source;
    const target* via_source;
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
  bool uses_part_clock{};
  std::vector<group> groups;

  module_view evaluate(control_values&, stroke, input) const noexcept;

public:
  explicit target(const module_spec& spec) : module(&spec) {}

  const module_spec& spec() const noexcept {
    return *module;
  }

  bool moves_gate() const noexcept;
  bool connect(const route&, std::span<const target> modulators);
  double envelope(const modulation_frame&, envelope_time) const noexcept;
  double combined(const modulation_frame&, const part_clock* = nullptr) const noexcept;
  double sample(const modulation_frame&, unsigned slot, const part_clock&) const noexcept;

  // the view borrows either the patch or the caller's scratch values. independent
  // reads of one target never share writable state.
  module_view read(
      control_values& scratch,
      stroke scope,
      const modulation_frame& note,
      const part_clock* part = nullptr
  ) const noexcept {
    return evaluate(scratch, scope, {&note, part});
  }

  module_view read(control_values& scratch, const shared_controls& chord) const noexcept {
    return evaluate(scratch, stroke::shared, {chord.last, nullptr, &chord});
  }

  part_trigger trigger(
      control_values&,
      stroke,
      const modulation_frame&,
      double duration = 0,
      held_beats beats = {},
      const render_time* time = nullptr
  ) const noexcept;

  bool follows_last(auto&& moving) const noexcept {
    for (const auto& group : groups) {
      for (const auto& link : group.incoming) {
        const auto& settings = link.route->base;
        if (settings.on() && !settings.follow() && (moving(link.from) || moving(link.via))) {
          return true;
        }
      }
    }
    return false;
  }

  void visit(const control_values& values, auto&& emit) const noexcept {
    const auto fields = ports(module->kind());
    for (const auto& group : groups) {
      emit(module->id, unsigned(group.port - fields.data()), values[group.port->field]);
    }
  }
};

// indices stay in patch order for MIDI, meter and voice state. only the
// evaluation order changes when a movement feeds another movement.
struct modulation_plan {
  std::vector<target> nodes;
  std::vector<unsigned> order;

  explicit modulation_plan(std::span<const module_spec> mods);
  bool schedule();
};

} // namespace knf::player
