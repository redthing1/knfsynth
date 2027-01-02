#pragma once

#include "knf/dsp/effects/effect.hpp"
#include "knf/dsp/effects/phase_match.hpp"
#include "knf/dsp/mix.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/table_workspace.hpp"
#include "knf/patch/pattern.hpp"
#include "knf/player/follower.hpp"
#include "knf/player/modulation.hpp"
#include "knf/player/repeat.hpp"
#include "knf/player/wiring.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <map>
#include <memory>
#include <optional>
#include <span>
#include <vector>

namespace knf::player {

constexpr double route_slew(double rate) noexcept {
  return 1. / (.004 * rate);
}

// all held notes hear the same path change. a fresh strike starts at the destination.
struct source_route {
  unsigned target{};
  frame start{indefinite};
  std::array<double, limits::chain> from{};

  double progress(frame now, double rate) const noexcept {
    return start == indefinite ? 1 : std::clamp((now - start) * route_slew(rate), 0., 1.);
  }

  bool moving(frame strike, frame now, double rate) const noexcept {
    return strike < start && start <= now && progress(now, rate) < 1;
  }

  double weight(unsigned index, double position) const noexcept {
    return std::lerp(from[index], double(index == target), position);
  }
};

// each stack member has its own source and insert state. the played note
// still owns the gate, expression, glide and stealing priority.
struct part_voice {
  const voice& note;
  unsigned slot;

  unsigned index() const noexcept {
    return slot / limits::voices;
  }
};

struct insert;

struct oscillator_output {
  target controls;
  std::optional<unsigned> to;
  std::vector<dsp::wire_motion> motion;
};

struct receive_link {
  node_id id;
  const mix_tap* from;
  const mix_tap* to;
  const target* bank{};
  std::unique_ptr<dsp::soundboard> board;
  dsp::receive_tape tape{};
};

struct source {
  target controls;
  receive_link* stream{};
  std::vector<oscillator_output> outputs;
  source_ports ports;
  std::vector<unsigned> hit_clocks;
  source_route output, band;
  bool can_split{};
  std::vector<dsp::source_copy> copies;
  bool copy_band{};
  modulation_stops stops;
  std::span<insert> mod_fx;
  dsp::source_voices voices;

  explicit source(const module_spec& spec) : controls(spec) {}

  void start(part_voice) noexcept;
};

// input zero is the direct sum. only a mixer at the entrance can take
// a main output away from it. later mixers add copies to the signal so far.
struct input_layout {
  std::vector<node_id> lanes;
  unsigned initial{};

  input_layout() = default;
  explicit input_layout(const insert_chain&);
  unsigned slot(node_id) const noexcept;

  unsigned count() const noexcept {
    return lanes.empty() ? 0 : 1 + unsigned(lanes.size());
  }
};

struct insert {
  target controls;
  dsp::effect processor;
  dsp::phase_match alignment, direct;
  unsigned extent;
  unsigned input_offset{};
  bool additive{};
  std::optional<unsigned> driver;
  const dsp::stereo* sidechain{};

  struct power {
    // start a new note at its chosen setting. only live switches need a fade.
    double gain = -1;
    bool sleeping{};
  };

  std::vector<power> switches;

  insert(const module_spec& spec, unsigned extent) : controls(spec), extent(extent) {}

  void prepare(unsigned count) {
    switches.resize(count);
    processor.prepare(controls.spec().kind(), count);
  }

  void reset(unsigned slot) noexcept {
    switches[slot] = {};
    processor.reset(slot);
    alignment.reset(slot);
    direct.reset(slot);
  }

  void widen(unsigned slot) noexcept {
    processor.widen(slot);
    alignment.widen(slot);
    direct.widen(slot);
  }
};

struct insert_view {
  insert& node;
  std::span<insert> children;
};

// the prepared list is in playing order. both sizing and rendering
// consume a whole subtree before advancing to its next sibling.
inline insert_view next_stage(std::span<insert>& chain) noexcept {
  auto& node = chain.front();
  auto children = chain.subspan(1, node.extent - 1);
  chain = chain.subspan(node.extent);
  return {node, children};
}

enum class onset { pending, started, missed };

struct feed {
  target controls;
  unsigned destination;
};

struct source_send {
  target controls;
  unsigned destination;
  std::vector<double> levels;
  dsp::phase_match before_amp, after_amp;
  double peak{};

  void reset(unsigned slot) noexcept {
    before_amp.reset(slot);
    after_amp.reset(slot);
  }

  void widen(unsigned slot) noexcept {
    before_amp.widen(slot);
    after_amp.widen(slot);
  }
};

struct velocity_ramp {
  double current{}, target{}, ratio{};
  unsigned left{};
};

struct part_timing {
  // index zero is the direct signal, also the initial mix without groups.
  std::array<double, limits::bus> levels{1.};
  linear_ramp selection;
  velocity_ramp amp_touch, output_touch;
  dsp::mix_state mix;
  double next_amp{-1.};
  double duration{};
  held_beats beats{};
  onset attack{};
  bool stereo{};
  bool amp_closed{};
};

struct path {
  const part& data;
  chord held;
  repeat_rule* rule{};
  std::vector<voice_sum*> listeners;
  unsigned destination{};
  unsigned outputs{};
  std::vector<feed> sends;
  std::array<double, limits::bus> send_peaks{};
  std::vector<source_send> copies;
  target amp;
  std::vector<part_memory> movements;
  std::vector<part_timing> timing;
  std::span<dsp::oscillator_audition> auditions;
  std::vector<source> sources;
  std::vector<source_link> tuning;
  input_layout inputs;
  unsigned taps{}, mix_index{}, amp_index{};
  bool stereo_inserts{}, in_solo{};
  std::vector<const target*> branch_positions;
  std::vector<insert> inserts;

  explicit path(const part& p) : data(p), amp(p.amp), inputs(p.inserts) {}

  voice_origin origin() const noexcept {
    return {data.pad, rule && rule->settings.base.on() ? rule->settings.id : 0};
  }

  std::span<insert> mix_inserts() noexcept {
    return std::span(inserts).subspan(mix_index);
  }

  std::span<insert> inserts_before_amp() noexcept {
    return mix_inserts().first(amp_index - mix_index);
  }

  std::span<insert> inserts_after_amp() noexcept {
    return std::span(inserts).subspan(amp_index);
  }

  bool stereo_at(const insert& effect, unsigned slot) const noexcept {
    // the modulation outlets stay mono even after the part widens.
    return timing[slot].stereo && &effect >= inserts.data() + mix_index;
  }

  bool can_resume(const insert& effect, unsigned slot) const noexcept {
    // a stopped pre-amp processor may still hold energy from its last input.
    return !timing[slot].amp_closed || &effect >= inserts.data() + amp_index;
  }

  unsigned stack(stroke scope) const noexcept {
    return unsigned(data.settings.values(scope).stack());
  }

  bool owns(part_voice member) const noexcept {
    return member.index() < stack(member.note.scope);
  }

  void each_member(const voice& note, auto visit) const noexcept {
    const auto count = stack(note.scope);
    for (unsigned i = 0; i < count; ++i) {
      visit(part_voice{note, note.slot + i * limits::voices});
    }
  }

  void reset() noexcept;
  void start(const voice&) noexcept;
  void rebind(const voices&) noexcept;
  part_trigger trigger(
      control_values&, part_voice, const render_time* time = nullptr, modulation_sink* = nullptr
  ) const noexcept;
};

struct edit {
  node_id id;
  unsigned port;
  stroke scope;
  std::optional<double> value;
};

enum class edit_result {
  rejected,
  applied,
  mode_changed,
  strokes_changed,
  timing_changed,
  event_changed,
  rule_changed,
  length_changed,
  input_changed
};

// the patch owns all settings. paths point into that storage for their whole
// lifetime. only a structural edit needs another program.
class program {
  struct entry {
    module_spec* module;
    target* destination;
    double depth_limit{};
    source* generator{};
    insert* processor{};
    const path* owner{};
  };

  patch sound;
  pattern sequence;
  modulation_plan movements;
  std::map<node_id, entry> index;
  std::unique_ptr<dsp::table_workspace> scans;
  std::vector<dsp::oscillator_audition> auditions;
  std::vector<target> pad_controls;
  std::vector<path> paths;

  std::vector<mix_tap> taps;
  std::vector<receive_link> streams;

  struct render_pass {
    std::vector<unsigned> paths;
    std::vector<receive_link*> boards;
  };

  std::vector<render_pass> passes;
  std::vector<repeat_rule> repeats;
  input_layout inputs;
  std::vector<insert> bus;
  target output;

  program(patch&&, pattern&&);
  bool add(module_spec&, target* destination = nullptr, const path* owner = nullptr);
  bool build();
  bool build_path(part&);
  bool build_outputs(part&, path&);
  bool build_chain(
      insert_chain&, path* owner = nullptr, std::span<const wired_source> wiring = {}
  );
  bool build_routes();
  bool build_listeners();
  bool order_paths();
  void reset_listeners(program* previous = nullptr) noexcept;
  bool valid_phrase(const phrase&) const noexcept;
  bool valid_holds(std::span<const held_value>) const noexcept;
  bool valid_repeat(const drawing_data&) const noexcept;

  const target& controls_for(const pad& drum) const noexcept {
    return pad_controls[&drum - sound.pads.data()];
  }

  friend class instrument;

public:
  program(const program&) = delete;
  program& operator=(const program&) = delete;
  static bool validate(patch, pattern);
  static std::unique_ptr<program> prepare(patch, pattern = {}, double rate = dsp::maximum_rate);

  const patch& settings() const noexcept {
    return sound;
  }

  const pattern& preview() const noexcept {
    return sequence;
  }

  std::span<const path> parts() const noexcept {
    return paths;
  }

  const modulation_plan& modulation() const noexcept {
    return movements;
  }

  std::span<const repeat_rule> rules() const noexcept {
    return repeats;
  }

  std::span<const mix_tap> listened_mixes() const noexcept {
    return taps;
  }

  const module_spec* find(node_id) const noexcept;
  const pad* find_pad(node_id) const noexcept;
  const step* find_step(node_id) const noexcept;
  edit_result set(const edit&) noexcept;
  bool exchange_holds(node_id, std::vector<held_value>&) noexcept;
  bool replace_drawing(node_id, stroke, drawing_data&) noexcept;
};

} // namespace knf::player
