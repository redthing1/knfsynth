#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/slice.hpp"
#include "knf/dsp/trigger.hpp"
#include "knf/patch/module.hpp"

namespace knf::dsp {

struct source_output;

// the centre clock runs before phase offsets and unison. its track lives
// until every receiver in this slice has consumed it.
struct sync_clock {
  sample_block phase, step;

  double window(unsigned i, double time, double amount) const noexcept {
    const double position = phase[i] + time * step[i];
    return 1 - amount * signal::sine(position + .25);
  }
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
};

struct source_input {
  sample_block phase, frequency, ring, sync;

  // fraction of each sample left after its reset. a link stays active
  // between resets, even in a block with no events.
  std::array<double, quantum> remaining;

  struct window {
    const sync_clock* clock;
    wire_curve amount;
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
      wire_motion* motion = nullptr
  ) noexcept;
};

} // namespace knf::dsp
