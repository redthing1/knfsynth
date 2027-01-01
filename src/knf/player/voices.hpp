#pragma once

#include "knf/player/modulation.hpp"
#include "knf/player/timeline.hpp"

#include <algorithm>
#include <array>
#include <bitset>
#include <cstdint>
#include <optional>
#include <utility>

namespace knf::player {

// all parts hearing the same stream share a note. direct keys, pads and
// their repeats can retrigger independently.
struct voice_origin {
  node_id pad{}, rule{};

  bool operator==(const voice_origin&) const noexcept = default;
};

enum class key_owner { player, pattern, audition };

struct key_state {
  note trigger;
  frame gate{indefinite};
  key_owner owner{};
  node_id rule{};
  int root{trigger.key}; // original input for Repeat capture, before any intervals
  int shift{};
  std::optional<double> pressure{};
  double tuning{};
  bool pedalled{};

  bool from_pattern() const noexcept {
    return owner == key_owner::pattern;
  }

  double pitch_from(double base) const noexcept;
  void transpose(int semitones) noexcept;

  voice_origin origin() const noexcept {
    return {trigger.pad, rule};
  }
};

struct chord {
  int low{128}, high{-1};

  bool includes(key_role role, int key) const noexcept {
    switch (role) {
    case key_role::lowest:
      return key == low;
    case key_role::highest:
      return key == high;
    case key_role::inner:
      return low < key && key < high;
    default:
      return true;
    }
  }
};

struct linear_ramp {
  frame start{indefinite};
  double duration{}, initial{1}, target{1};

  bool settled(double now) const noexcept {
    return !duration || now - start >= duration;
  }

  double offset(double now) const noexcept {
    if (settled(now)) {
      return 0;
    }
    return (initial - target) * (1 - std::max(now - start, 0.) / duration);
  }

  double level(double now) const noexcept {
    return target + offset(now);
  }

  bool ended(frame now) const noexcept {
    return target == 0 && settled(now);
  }

  void move(frame now, double frames, double to) noexcept {
    initial = level(now);
    target = to;
    start = now;
    duration = frames;
  }
};

struct expression_ramp : linear_ramp {
  void follow(const render_time&, double value, bool onset) noexcept;
  double correction(const render_time&, std::optional<double> value) noexcept;
};

struct voice_fade : linear_ramp {
  bool stopping{};

  struct touch {
    double ms, retained;
  };

  void begin(frame now, double rate, std::optional<touch> hit = {}) noexcept;

  // a forced stop must not act like another strike.
  double damping(frame now) const noexcept {
    return 1 - (stopping ? initial : level(now));
  }
};

// keep each row length in step across modulators, including live length edits.
inline constexpr unsigned row_lengths = std::size(step_cells) + 1;
using rotations = std::array<std::uint8_t, row_lengths>;

struct played_pitch {
  double key{}, tuning{};
};

struct voice {
  // slots index a path's DSP state. different inputs never share a path.
  unsigned slot{}, held_slot{}, turn{};
  unsigned repeat_step{}; // one-based, zero for voices outside the grid
  rotations rotated{};
  key_state playing;
  const pad* drum{};
  stroke scope{};
  frame start{};
  voice_fade fade;
  double energy{};
  expression_ramp pitch_wheel, finger, pressure;
  frame glide_at{};
  played_pitch glide_from;
  double glide_ms{}, glide_snap{}, phase{};

  modulation_frame controls;
  std::bitset<limits::modulators> captured;
  std::array<double, limits::modulators> locks{}, cycles{};
  lfo_history restarted;
  std::bitset<limits::parts> active;

  unsigned seed() const noexcept {
    return turn + 1 + playing.rule * 0x735a2d97u;
  }

  bool held(frame now) const noexcept {
    return playing.gate > now && (fade.target > 0 || fade.start > now);
  }

  void hold(std::span<const module_spec>, std::span<const held_value>) noexcept;
  unsigned variation_step(const control_values&) const noexcept;
  void follow_bend(const render_time&, double bend) noexcept;
  double pitch(double time, double rate) const noexcept;
  std::span<const double> glide(const render_time&, std::span<double> ratios) const noexcept;
  played_pitch position(double time, double rate) const noexcept;
  void retarget(key_state, std::optional<played_pitch>, frame, const control_values&) noexcept;
};

struct strike {
  key_state key;
  const pad* drum;
  double phase;
};

// a same-frame choke can silence an accepted MIDI gate before it needs a voice.
struct voice_start {
  voice* fresh{};
  bool accepted{};
};

struct key_match {
  bool input{}, voice{};
};

// polyphony and stealing are global. each input owns its own sequence of
// attacks and chooses slots independently of the physical pool.
class voices {
  std::array<voice, limits::voices> pool{};
  std::array<unsigned, limits::voices> order{};
  unsigned count{}, stolen{};

  // a held key can outlive every voice it has started.
  std::array<key_state, limits::held_keys> held{};
  unsigned keys{};
  voice* lead{};

  struct sequence {
    voice_origin origin;
    unsigned next{};
    rotations cursor{};
  };

  // one direct input per pad or keyboard, plus at most one repeat per part.
  std::array<sequence, limits::pads + 1 + limits::parts> sequences{};
  unsigned used{};

  sequence& sequence_for(voice_origin) noexcept;

  void remember(const key_state&, frame) noexcept;
  key_match update_keys(node_id, frame, bool automatic, auto update) noexcept;
  double resolve_choke_tie(const strike&, frame now, bool can_layer) noexcept;
  unsigned victim(frame now, bool generated) const noexcept;
  voice* acquire(unsigned capacity, frame now, bool generated) noexcept;

public:
  voices() noexcept;

  unsigned size() const noexcept {
    return count;
  }

  // Unlike a part's oscillator slot, a pool index identifies the same
  // playing key across pads, stacks and all passes of the mixer.
  unsigned index(const voice& note) const noexcept {
    return unsigned(&note - pool.data());
  }

  unsigned take_stolen() noexcept {
    return std::exchange(stolen, 0u);
  }

  void decay_energy(frame elapsed, double rate) noexcept;

  const voice& operator[](unsigned i) const noexcept {
    return pool[order[i]];
  }

  voice& operator[](unsigned i) noexcept {
    return pool[order[i]];
  }

  std::span<const key_state> inputs() const noexcept {
    return {held.data(), keys};
  }

  chord held_chord(voice_origin, frame now) const noexcept;

  voice_start start(const strike&, const control_values&, frame now, double rate) noexcept;
  voice* press(
      const strike&, const control_values&, frame now, double rate, bool audible = true
  ) noexcept;
  void release_rule(node_id, frame now, std::optional<pad_stroke> input = {}) noexcept;
  void share_attack(unsigned position, node_id rule, unsigned capacity) noexcept;
  bool end_auditions(frame now, double rate) noexcept;
  key_match release(node_id, frame now, bool automatic = false) noexcept;
  void key_pressure(node_id, std::optional<double>, frame now) noexcept;
  void key_sustain(node_id, frame now) noexcept;
  void key_tuning(node_id, double semitones, frame now) noexcept;
  void expire(const control_values&, frame now, double rate) noexcept;
  void change_mode(const control_values&, frame now, double rate) noexcept;
  unsigned available(unsigned frames, frame now) const noexcept;
  void retire(unsigned position) noexcept;
  void reset() noexcept;

  void retain_sequences(std::span<const part>) noexcept;

  void reset_sequence() noexcept {
    used = 0;
  }
};

} // namespace knf::player
