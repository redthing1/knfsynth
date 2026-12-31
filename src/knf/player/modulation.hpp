#pragma once

#include "knf/dsp/trigger.hpp"
#include "knf/patch/patch.hpp"
#include "knf/player/timeline.hpp"

#include <algorithm>
#include <bitset>
#include <optional>
#include <vector>

namespace knf::player {

constexpr unsigned input_count = std::size(ids::inputs);
constexpr unsigned stack_slot = ids::stackIndex - ids::inputs[0];

inline unsigned step_at(const control_values& m) noexcept {
  const unsigned count = unsigned(m.slots());
  return std::min(count - 1, unsigned(m.level() * count / 100));
}

inline bool song_contour(const control_values& m) noexcept {
  return m.kind() == module_kind::contour && contour_clock(m.clock()) == contour_clock::song &&
         contour_mode(m.mode()) != contour_mode::scan && !reads_trigger(m);
}

double song_position(
    const control_values&, const contour_shape&, double beat, double seconds
) noexcept;

struct envelope_time {
  double age{}, gate{};
  held_beats beats{};

  double sample(module_view shape) const noexcept;
};

// Keep a simultaneous accent and its address together. The lower index
// wins ties so the result is independent of stack and render order.
struct motion_hit {
  float strength{};
  unsigned index{};

  void include(motion_hit other) noexcept {
    if (other.strength > strength || (other.strength == strength && other.index < index)) {
      *this = other;
    }
  }
};

// A movement with memory advances once per control interval. Host block
// boundaries and the number of notes listening to it do not change its time.
struct motion_memory {
  frame at{-1};
  dsp::trigger edge;
  double value{}, marker{-1};
  std::uint8_t clock{}, next_step{};
  dsp::hit_pattern pattern;
  motion_hit accent, pending;

  void hear(module_kind hand, std::span<const dsp::trigger_event> events) noexcept {
    for (const auto& hit : events) {
      if (pattern(hit)) {
        // A mark keeps its place on a return stroke. A stream has no
        // drawing, so count every pulse, including the ones we skipped.
        const unsigned index = hand == module_kind::contact ? hit.row : hit.number - 1;
        pending.include({hit.strength, index});
      }
    }
  }

  void advance(unsigned index, const control_values&) noexcept;
  void follow_beat(double beat, const control_values&) noexcept;
  double step(
      module_view, const render_time&, const control_values* base = nullptr, motion_hit hit = {}
  ) noexcept;
};

struct part_memory {
  node_id id;
  mutable std::vector<motion_memory> history;
};

struct stack_position {
  double index{};
  unsigned count{1};

  constexpr stack_position() = default;

  constexpr stack_position(unsigned member, unsigned count) noexcept : count(count) {
    if (count > 1) {
      index = (2. * member - (count - 1)) / (count - 1);
    }
  }

  constexpr double detune(double cents) const noexcept {
    return index * cents;
  }

  constexpr double pan(double center, double spread) const noexcept {
    return std::clamp(center + index * spread, -100., 100.);
  }
};

struct part_state {
  const render_time* time{};
  std::span<const part_memory> movements;
  unsigned voice{};
  stack_position position{};
};

// a part has its own clock. evaluate shared expressions once per part,
// even when a result reaches several controls by different paths.
struct part_clock : envelope_time {
  part_state state;
  bool key_time{};
  mutable std::bitset<limits::modulators> ready;
  mutable std::array<double, limits::modulators> values{};

  explicit part_clock(envelope_time time, part_state state = {}) noexcept
      : envelope_time(time), state(state) {}

  part_clock(envelope_time key, stack_position position) noexcept
      : envelope_time(key), key_time(true) {
    state.position = position;
  }
};

struct part_trigger {
  const control_values& amp;
  double gate;
  part_clock local;

  double pitch(double key) const noexcept {
    return key + amp.pitch() + local.state.position.detune(amp.stack_detune()) * .01;
  }

  double pan(double pad) const noexcept {
    return local.state.position.pan(amp.pan() + pad, amp.stack_pan());
  }
};

using motion_history = std::array<motion_memory, limits::modulators>;

struct modulation_frame {
  envelope_time key;
  std::array<double, input_count + limits::modulators> values{};
  std::bitset<limits::modulators> held, per_part, per_member;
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
    double read(const modulation_frame&, const input&) const noexcept;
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
  bool uses_part_clock{}, uses_stack{};
  unsigned memory{limits::modulators};
  std::vector<group> groups;

  module_view evaluate(control_values&, stroke, input, modulation_sink*) const noexcept;
  const group* group_for(param) const noexcept;

public:
  explicit target(const module_spec& spec) : module(&spec) {}

  const module_spec& spec() const noexcept {
    return *module;
  }

  void prepare_duration(unsigned slots);
  void inherit_duration(const target&) noexcept;
  bool connect(const route&, const modulation_plan&);

  bool modulates(param field) const noexcept {
    return group_for(field) != nullptr;
  }

  bool varies_by_member() const noexcept {
    return uses_stack;
  }

  double envelope(
      const modulation_frame&, envelope_time, const part_clock* = nullptr
  ) const noexcept;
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
