#pragma once

#include "knf/dsp/trigger.hpp"
#include "knf/patch/patch.hpp"
#include "knf/player/timeline.hpp"
#include <bitset>
#include <optional>

namespace knf::player {

constexpr unsigned input_count = std::size(ids::inputs);

inline bool triggered_contour(const control_values& m) noexcept {
  return m.kind() == module_kind::contour &&
         contour_mode(unsigned(m.mode())) == contour_mode::trigger;
}

inline bool reads_trigger(const control_values& m) noexcept {
  return triggered_contour(m) || (m.kind() == module_kind::hold && m.clock() == 1);
}

struct envelope_time {
  double age{}, gate{};
  held_beats beats{};

  double sample(module_view shape) const noexcept;
};

// A movement with memory advances once per control interval. Host block
// boundaries and the number of notes listening to it do not change its time.
struct motion_memory {
  frame at{-1};
  dsp::trigger edge;
  double value{}, marker{-1};
  unsigned clock{};

  double step(module_view, const render_time&, const control_values* base = nullptr) noexcept;
};

struct part_memory {
  node_id id;
  mutable std::array<motion_memory, limits::voices> history;
};

struct part_state {
  const render_time* time{};
  std::span<const part_memory> movements;
  unsigned voice{};
};

// a part has its own clock. evaluate shared expressions once per part,
// even when a result reaches several controls by different paths.
struct part_clock : envelope_time {
  part_state state;
  mutable std::bitset<limits::modulators> ready;
  mutable std::array<double, limits::modulators> values{};

  explicit part_clock(envelope_time time, part_state state = {}) noexcept
      : envelope_time(time), state(state) {}
};

struct part_trigger {
  const control_values& amp;
  double gate;
  part_clock local;
};

using motion_history = std::array<motion_memory, limits::modulators>;

struct modulation_frame {
  envelope_time key;
  std::array<double, input_count + limits::modulators> values{};
  std::bitset<limits::modulators> held, per_part;
  motion_history history;

  double& input(node_id id) noexcept {
    return values[id - ids::inputs[0]];
  }

  double& custom(unsigned index) noexcept {
    return values[input_count + index];
  }
};

struct channel_controls {
  double pressure{}, wheel{}, bend{};

  void apply(modulation_frame& frame, std::optional<double> finger) const noexcept {
    frame.input(ids::pressure) = finger.value_or(pressure);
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

struct modulation_plan;

// A shared effect publishes one value for the whole chord. It has no
// per-note clock, and no entry in the patch's list of modulators.
struct control_output {
  node_id id;
  unsigned slot;
  double value{};
  bool active{};
};

struct modulation_sink {
  virtual void contribution(node_id, double amount) noexcept = 0;
};

class target {
  friend struct modulation_plan;

  struct input {
    const modulation_frame* note;
    const part_clock* part{};
    const shared_controls* chord{};
  };

  struct origin {
    static constexpr unsigned absent = input_count + limits::modulators;
    unsigned slot = absent;
    const target* node{};
    const control_output* output{};

    explicit operator bool() const noexcept {
      return slot != absent || output;
    }

    bool active() const noexcept;
    double read(const modulation_frame&, const part_clock*) const noexcept;
  };

  struct connection {
    const module_spec* route;
    origin from, via;
    bool bipolar;

    double amount(stroke, input) const noexcept;
  };

  struct group {
    const port_info* port;
    std::vector<connection> incoming;
    mutable std::vector<double> held{};

    std::span<double> row(unsigned slot) const noexcept;
    void recall(modulation_sink&, unsigned slot) const noexcept;

    void apply(control_values&, stroke, input, modulation_sink*) const noexcept;
    bool timing() const noexcept;
  };

  const module_spec* module;
  bool uses_part_clock{};
  unsigned memory{limits::modulators};
  std::vector<group> groups;

  module_view evaluate(control_values&, stroke, input, modulation_sink*) const noexcept;
  const group* duration_group() const noexcept;

public:
  explicit target(const module_spec& spec) : module(&spec) {}

  const module_spec& spec() const noexcept {
    return *module;
  }

  void prepare_duration(unsigned slots);
  void inherit_duration(const target&) noexcept;
  bool moves_gate() const noexcept;
  bool connect(const route&, const modulation_plan&);
  double envelope(const modulation_frame&, envelope_time) const noexcept;
  bool remembers_input() const noexcept;
  bool transforms_input() const noexcept;
  double transform(const modulation_frame&, const part_clock* = nullptr) const noexcept;
  double sample(const modulation_frame&, unsigned slot, const part_clock&) const noexcept;

  // the view borrows either the patch or the caller's scratch values. independent
  // reads of one target never share writable state.
  module_view read(
      control_values& scratch,
      stroke scope,
      const modulation_frame& note,
      const part_clock* part = nullptr,
      modulation_sink* sink = nullptr
  ) const noexcept {
    return evaluate(scratch, scope, {&note, part}, sink);
  }

  module_view read(
      control_values& scratch, const shared_controls& chord, modulation_sink* sink = nullptr
  ) const noexcept {
    return evaluate(scratch, stroke::shared, {chord.last, nullptr, &chord}, sink);
  }

  part_trigger trigger(
      control_values&,
      stroke,
      const modulation_frame&,
      double duration = 0,
      held_beats beats = {},
      part_state = {},
      modulation_sink* = nullptr
  ) const noexcept;

  bool follows_last(auto&& moving) const noexcept {
    for (const auto& group : groups) {
      for (const auto& link : group.incoming) {
        const auto& settings = link.route->base;
        if (settings.on() && !settings.follow() &&
            (moving(link.from.slot) || moving(link.via.slot))) {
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
  std::vector<control_output> outputs;
  std::vector<unsigned> order;
  std::vector<node_id> memories;

  modulation_plan() = default;
  explicit modulation_plan(std::span<const module_spec> mods);
  target::origin find(node_id id) const noexcept;
  bool schedule();
};

} // namespace knf::player
