#pragma once

#include "knf/player/modulation.hpp"
#include "knf/player/timeline.hpp"

#include <bitset>
#include <optional>

namespace knf::player {

struct key_state {
  note trigger;
  frame gate{indefinite};
  bool automatic{};
  node_id rule{};
  int shift{};
};

struct voice_fade {
  frame start{indefinite};
  double duration{}, initial{1}, target{1};

  bool stopping{};

  struct touch {
    double ms, retained;
  };

  void begin(frame now, double rate, std::optional<touch> hit = {}) noexcept;

  // a forced stop must not act like another strike.
  double damping(frame now) const noexcept {
    return 1 - (stopping ? initial : level(now));
  }

  bool settled(frame now) const noexcept {
    return start == indefinite || now - start >= duration;
  }

  double level(frame now) const noexcept {
    if (settled(now)) {
      return target;
    }
    return target + (initial - target) * (1 - (now - start) / duration);
  }

  bool ended(frame now) const noexcept {
    return target == 0 && settled(now);
  }
};

struct voice {
  unsigned slot{}, strike_index{};
  unsigned turn{}, held_slot{};
  key_state playing;
  const pad* drum{};
  stroke scope{};
  frame start{};
  voice_fade fade;
  frame glide_at{};
  double glide_from{}, glide_ms{}, phase{};

  modulation_frame controls;
  std::bitset<limits::modulators> captured;
  std::array<double, limits::modulators> locks{}, cycles{};
  std::bitset<limits::parts> active;

  bool held(frame now) const noexcept {
    return playing.gate > now && (fade.target > 0 || fade.start > now);
  }

  void hold(std::span<const module_spec>, std::span<const step::hold>) noexcept;
  unsigned variation_step(const control_values&) const noexcept;
  double pitch(double time, double rate) const noexcept;
  void retarget(key_state, double from, frame time, double glide) noexcept;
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

struct key_release {
  bool input{}, voice{};
};

// keep a fixed set of voice indices. stealing or releasing one voice never
// moves the oscillator, filter or sample history of its neighbours.
class voices {
  std::array<voice, limits::voices> pool{};
  std::array<unsigned, limits::voices> order{};
  unsigned count{};

  // a held key can outlive every voice it has started.
  std::array<key_state, limits::held_keys> held{};
  unsigned keys{};
  voice* lead{};
  unsigned serial{};
  std::array<unsigned, 128> pad_turns{};

  void remember(const key_state&, frame) noexcept;
  double resolve_choke_tie(const strike&, frame now, bool can_layer) noexcept;
  voice* acquire(unsigned capacity, frame now, bool generated) noexcept;

public:
  voices() noexcept;

  unsigned size() const noexcept {
    return count;
  }

  const voice& operator[](unsigned i) const noexcept {
    return pool[order[i]];
  }

  voice& operator[](unsigned i) noexcept {
    return pool[order[i]];
  }

  std::span<const key_state> inputs() const noexcept {
    return {held.data(), keys};
  }

  voice_start start(const strike&, const control_values&, frame now, double rate) noexcept;
  voice* press(
      const strike&, const control_values&, frame now, double rate, bool audible = true
  ) noexcept;
  void release_rule(node_id, frame now, std::optional<pad_stroke> input = {}) noexcept;
  key_release release(node_id, frame now, bool automatic = false) noexcept;
  void expire(const control_values&, frame now, double rate) noexcept;
  void change_mode(const control_values&, frame now, double rate) noexcept;
  unsigned available(unsigned frames, frame now) const noexcept;
  void retire(unsigned position) noexcept;
  void reset() noexcept;

  void rekey_pads(std::span<const pad> before, std::span<const pad> after) noexcept;

  void reset_sequence() noexcept {
    serial = 0;
    pad_turns = {};
  }
};

} // namespace knf::player
