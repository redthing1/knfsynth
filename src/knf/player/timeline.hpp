#pragma once

#include "knf/patch/pattern.hpp"

#include <limits>
#include <optional>

namespace knf::player {

using frame = std::int64_t;
constexpr frame indefinite = std::numeric_limits<frame>::max();

struct pad_stroke {
  node_id pad{};
  bool alternate{};

  bool operator==(const pad_stroke&) const = default;
};

struct note {
  node_id id{};
  int key{48};
  int velocity{100};
  node_id pad{};
  bool alternate{};
  node_id preview{};
  int channel{}; // 1–16 for MIDI, zero for local keys and pattern events

  pad_stroke input() const noexcept {
    return {pad, pad && alternate};
  }
};

// Pattern and Repeat schedule edges. Clocked movements read the same
// grid backwards from the song position, including before beat zero.
struct step_grid {
  double swing;

  double delay(frame step, double offset = 0) const noexcept {
    return ((step % 2 ? swing : 0.) + offset) * .01;
  }

  double width(frame step) const noexcept {
    return 1 + delay(step + 1) - delay(step);
  }

  double index(double position) const noexcept;
};

struct tempo {
  double bpm;

  double seconds(double steps = 1) const noexcept {
    return steps * (60.0 * 4 / limits::steps_per_whole) / bpm;
  }

  static double period_beats(const control_values& lfo) noexcept;
  double period(const control_values& lfo) const noexcept;

  double onset(unsigned position, double swing, double offset) const noexcept;
};

// host positions describe the sample at which they arrive. a count-in can be negative.
struct transport {
  std::optional<double> beat;
  double bpm{};
  double tempo_increment{};
  bool playing{};
  std::optional<double> seconds{};
};

// length in beats of a run of samples, including a host tempo ramp.
struct beat_span {
  double first{};
  double step{};
  double change{};
  double input_rounding{};

  // allow a millionth of a sample for roundoff in accumulated beat distances.
  double tolerance() const noexcept {
    return step * 1e-6;
  }

  double elapsed(double frames) const noexcept;
  bool due(double remaining) const noexcept;
  unsigned before(double remaining, unsigned frames) const noexcept;
};

struct render_time {
  double rate;
  frame now;
  unsigned frames;
  frame first, until;
  double beat{}, song_seconds{}, bpm{};
  beat_span pulse{};

  double midpoint() const noexcept {
    return first + (until - first) * .5;
  }
};

// keep the current position when speed changes. at constant speed the
// clock still reads absolute sample time, independent of host block size.
struct lfo_time {
  double rate{}, offset{};

  double correction(double speed, const render_time& time, frame start = 0) noexcept {
    if (rate != speed) {
      if (rate) {
        offset += (time.now - start) * (rate - speed) / time.rate;
      }
      rate = speed;
    }
    return offset;
  }
};

using lfo_history = std::array<lfo_time, limits::modulators>;

// distance since a note or part began, stopping at its own gate.
// project locators can wrap independently of a held note.
struct held_beats {
  double elapsed{}, sampled{};
  void advance(const render_time&, double age_ms, double gate_ms, double stretch = 1.) noexcept;
};

class project_clock {
  double seconds_offset{};
  frame anchor{};
  double first_beat{}, bpm{}, increment{};
  bool rolling{};

public:
  void sync(transport, frame now, double rate, double local_bpm) noexcept;
  double beat_at(double sample, double rate) const noexcept;
  double tempo_at(double sample, double fallback) const noexcept;
  beat_span window(
      frame now, double rate, double local_bpm, std::optional<frame> preview
  ) const noexcept;

  double seconds_at(double sample, double rate, double local, bool preview) const noexcept {
    return preview && !rolling ? local : seconds_offset + sample / rate;
  }

  bool playing() const noexcept {
    return rolling;
  }

  bool has_beats(bool preview) const noexcept {
    return bpm > 0 && (rolling || !preview);
  }
};

// a pattern is one note source. the player's sample clock continues when
// the preview stops, so held keys and effect tails remain audible.
class timeline {
  struct entry {
    double offset;
    const step* event;
  };

  std::array<entry, limits::events> order{};
  frame length{1};
  double frames_per_step{};
  double remainder{};
  unsigned count{}, cursor{}, steps{};
  int current{-1};
  frame boundary() const noexcept;

public:
  bool running{};
  frame position{};

  void rebuild(const pattern&, double rate, double host_bpm = 0) noexcept;
  void follow(double samples) noexcept;
  void rewind(bool play) noexcept;
  const step* next() noexcept;
  unsigned available(unsigned frames) const noexcept;

  int step_index() const noexcept {
    return current;
  }
};

} // namespace knf::player
