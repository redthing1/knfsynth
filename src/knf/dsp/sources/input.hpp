#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/slice.hpp"
#include "knf/dsp/trigger.hpp"
#include "knf/patch/module.hpp"

namespace knf::dsp {

struct source_output;
class receive_tape;
class soundboard;

// the centre clock runs before phase offsets and unison. its track lives
// until every receiver in this slice has consumed it.
struct sync_clock {
  sample_block phase, step;
};

// each connection can count a different number of turns of the same clock.
struct sync_divider {
  std::uint8_t turn, length;

  bool advance(const sync_clock&, unsigned i, double at, unsigned next) noexcept;
};

struct wire_curve {
  double start, slope{}, bend{};

  double operator()(double t) const noexcept {
    return start + t * (slope + t * bend);
  }

  bool silent() const noexcept {
    return !start && !slope && !bend;
  }
};

struct wire_motion {
  struct control {
    double value{}, last{-1.};
    wire_curve move(double target, const render_slice&) noexcept;
  };

  control depth, window;
  sync_divider division{};
};

// crossings in the same sample share an instant. keep their strengths
// apart so the order of wires cannot pick the response.
struct sync_impulse {
  float hard, pull;
  double remaining;

  bool active() const noexcept {
    return hard > 0 || pull > 0;
  }

  void add(double at, double amount, bool soft) noexcept;
};

struct source_input {
  const stereo* part{};
  receive_tape* tape{};
  soundboard* board{};
  unsigned offset{};
  std::int64_t key_age{};
  sample_block phase, frequency, ring;
  // A single PM wire can supply a period for its waveform. Mixed
  // inputs still share the same summed phase and frequency tracks.
  const sync_clock* phase_driver{};
  wire_curve phase_depth{};
  bool pitch_wired{};
  std::array<sync_impulse, quantum> sync;

  struct window {
    const sync_clock* clock;
    wire_curve amount;
    bool divided;
    std::array<sync_divider, quantum> cycle;

    double gain(unsigned i, double time, double depth) const noexcept {
      double position = clock->phase[i] + time * clock->step[i];
      if (divided) {
        position = (cycle[i].turn + position) / cycle[i].length;
      }
      return (1 - depth * signal::sine(position + .25)) / (1 + depth);
    }
  };

  std::array<window, limits::chain> windows;
  unsigned window_count{};
  bool synced{};
  std::span<const trigger_event> events{};

  void clear(unsigned n) noexcept;
  void add(
      const source_output&,
      const control_values& driver,
      const control_values& wire,
      const render_slice&,
      wire_motion& motion,
      std::span<float> crossings = {}
  ) noexcept;

private:
  void add_clock(
      const source_output&,
      const control_values& wire,
      const render_slice&,
      wire_motion&,
      wire_curve depth,
      bool soft,
      std::span<float> crossings
  ) noexcept;
};

} // namespace knf::dsp
