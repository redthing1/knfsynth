#pragma once

#include "knf/dsp/sources/classic_stack.hpp"
#include "knf/dsp/sources/harmonics.hpp"
#include "knf/dsp/sources/operator.hpp"
#include "knf/dsp/sources/playback.hpp"
#include "knf/dsp/sources/pulse_spectrum.hpp"
#include "knf/dsp/sources/slice.hpp"
#include "knf/dsp/sources/source_peak.hpp"
#include "knf/dsp/sources/sync.hpp"
#include "knf/dsp/sources/table_comb.hpp"
#include "knf/dsp/sources/table_pull.hpp"
#include "knf/dsp/sources/table_warp.hpp"
#include "knf/dsp/sources/trajectory.hpp"
#include "knf/dsp/sources/wander.hpp"
#include "knf/dsp/sources/wrap.hpp"
#include "knf/patch/module.hpp"

#include <algorithm>
#include <cmath>
#include <optional>
#include <span>

namespace knf::dsp {

class classic_wave;
class pulse_wave;
struct source_input;
class formant_cache;
struct source_output;
struct table_group_scan;
struct table_workspace;

struct oscillator_tuning {
  double base, offset;

  oscillator_tuning(const control_values&, double reference) noexcept;
  double hz(double ratio = 1.) const noexcept;
};

inline double tuned_hz(const control_values& m, double reference) noexcept {
  return oscillator_tuning(m, reference).hz();
}

struct oscillator_rates {
  static constexpr double min_hz = .001;
  static constexpr double max_step = .466;
  double step, spread, side_rate;

  oscillator_rates(const control_values& m, double hz, double rate) noexcept
      : step(std::clamp(hz / rate, 0., max_step)), spread(m.width() * .01),
        side_rate(step * (1 + spread * .0148)) {}

  oscillator_rates(const control_values& m, const render_slice& slice) noexcept
      : oscillator_rates(m, tuned_hz(m, slice.hz), slice.rate) {}
};

inline double oscillator_tuning::hz(double ratio) const noexcept {
  return std::max(oscillator_rates::min_hz, base * ratio + offset);
}

// the peak bounds the cache for every member. the instantaneous shift
// still decides each read, independent of the length of the host block.
struct table_motion {
  std::span<const phase_motion> points;
  double peak{};

  explicit table_motion(std::span<const phase_motion> samples = {}) noexcept : points(samples) {
    for (const auto& frame : points) {
      peak = std::max(peak, std::abs(frame.shift));
    }
  }
};

struct pulse_state {
  double current{}, from{}, to{};
  unsigned first{};
};

struct table_passband {
  float hz{}, gain{};
  unsigned full{}, upper{};
};

struct table_position {
  double x{-1}, y{}, from{};
  comb_history comb{};
  table_warp warp{};
  table_pull pull{};
  table_passband pass{};
};

enum class table_output { all, split, group, remainder };

struct member_shift {
  ramp phase{};
  double lane{}, travel{};
  table_output read{};
  unsigned slot{};
  ramp level{1, 0}, pan{};
};

struct table_frame {
  table_step step{};
  table_output read{};
  const table_group_scan* group{};
  const drawing_data* older{};
  ramp fade{};
  table_workspace* workspace{};
};

struct oscillator_frame {
  harmonic_state* harmonics{};
  pulse_spectrum* pulses{};
  table_frame table{};
  bool peak_band{};
  classic_output layer{};
};

struct stack_filters {
  sync_outputs sync{};
  source_peak peak;
  phase_projection projection{};
};

struct oscillator_audition {
  stack_filters filters{};
  node_id source{};
  unsigned outlet{};
  std::int64_t next{-1};
  float last{}, from{}, last_side{}, from_side{};
  double fade{};

  bool sweeping() const noexcept {
    return outlet > source_taps::peak;
  }

  void select(node_id id, unsigned tap, const render_slice&) noexcept;
  void deliver(const source_output&, source_output&, const render_slice&, bool fresh) noexcept;
};

struct formant_state {
  double centre{}, sigma{}, peak{}, core{};
};

// raw clocks in 1/65536 turns. the spread plot reads the first played
// phase in 1/256 turns, including the phase control, scatter and pm.
struct oscillator_launch {
  std::uint16_t main, side, sub;
  std::uint8_t played;

  bool operator==(const oscillator_launch&) const = default;
};

// each member reads the same sources and control motion but keeps its own clock.
struct oscillator_source {
  module_view model;
  harmonic_state* harmonics;
  const classic_wave* classic;
  const source_input* input;
  table_frame table{};
  sync_events* events{};
  const pulse_wave* pulse{};
  const wrap_wave* wrapped{};
  const operator_wave* op{};
  table_motion trace{};
  const oscillator_rest* rest{};
  oscillator_launch* launch{};
  projected_cycle* projector{};
  formant_cache* packets{};
  ramp rotation{model.values.phase() * .01};
  bool reset_clocks{};
};

enum class member_mode { centre, clock, pair };

struct oscillator_clock {
  double phase{}, step{};
};

struct oscillator_state {
  double phase{}, side{.13}, sub{};
  double last_step{}, last_side_rate{}, last_sub_rate{};
  table_position position{};

  formant_state formant{};

  void render(
      const oscillator_source&,
      const render_slice&,
      source_output&,
      member_shift shift = {},
      member_mode mode = member_mode::centre
  ) noexcept;
};

struct unison_layout {
  struct position {
    double cents{}, phase{}, pan{}, lane{}, weight{};
    double tune{};

    render_slice transpose(render_slice slice) const noexcept {
      slice.hz *= std::exp2((cents + 100 * tune) / 1200.);
      return slice;
    }
  };

  explicit unison_layout(const control_values& m, double cursor = -1) noexcept;
  unison_layout(control_values&&, double = -1) = delete;
  position placement(unsigned slot) const noexcept;
  double offset_for(unsigned slot) const noexcept;
  static double spacing_for(double distance, double tuning) noexcept;
  static double lean_for(double origin, double pan) noexcept;

  unsigned first() const noexcept {
    return 1 - count % 2;
  }

  unsigned end() const noexcept {
    return first() + count;
  }

  unsigned count;
  std::array<double, 1 + limits::unison / 2> weights{};
  double gain, detune, scatter, stereo, spacing, wander, position_in_walk;

private:
  position mixed(position, unsigned slot) const noexcept;
  const control_values& controls;
};

class oscillator_bank {
  struct member {
    oscillator_state oscillator;
    classic_position tone{};
    double level{}, balance{}, offset{};
  };

  // slot zero supplies the sync clock even when only pairs are audible.
  static constexpr auto slots = 1 + 2 * (limits::unison / 2);
  std::array<member, slots> members{};
  stack_filters filters;
  unsigned active{}, resumed{};
  std::array<oscillator_launch, slots> launch_ticks{};
  std::uint8_t launch_first{}, launch_count{};
  std::int64_t next_frame{-1};
  bool fixed_start{true};

  wander_clock walk;
  double rotation{};

  classic_state classic{};
  wrap_state wrapping{};
  operator_state feedback{};
  pulse_state contour{};

  struct modulation_history {
    double phase{}, slope{}, frequency{};
    phase_motion last{};
    bool valid{};

    std::span<const phase_motion> measure(
        const source_input*, std::span<phase_motion>
    ) noexcept;
  } motion;

  void play(
      module_view,
      const render_slice&,
      const source_input*,
      source_output&,
      oscillator_frame,
      std::optional<unsigned> member = {}
  ) noexcept;
  void audition(
      oscillator_audition&,
      module_view,
      const render_slice&,
      const source_input*,
      source_output&,
      oscillator_frame
  ) const noexcept;

public:
  void reset(phase_mode mode = phase_mode::reset, unsigned seed = 0) noexcept;
  using heads = std::array<table_position, slots>;

  struct preview {
    heads positions{};
    sync_outputs sync{};
    source_peak peak;
  };

  void seek(const preview&) noexcept;
  void remember(preview&) const noexcept;
  void remember(heads& positions) const noexcept;

  // retain the attack order even if the held stack changes size or scatter.
  std::span<const oscillator_launch> launch() const noexcept {
    return std::span(launch_ticks).subspan(launch_first, launch_count);
  }

  bool free_running() const noexcept {
    return next_frame >= 0;
  }

  bool has_phase() const noexcept {
    return active || resumed || free_running();
  }

  double wander_cursor() const noexcept {
    return walk.cursor();
  }

  oscillator_clock clock() const noexcept {
    const auto& centre = members.front().oscillator;
    return {centre.phase, centre.last_step};
  }

  table_position position() const noexcept {
    return members.front().oscillator.position;
  }

  void render(
      module_view,
      const render_slice&,
      const source_input*,
      source_output&,
      oscillator_frame = {}
  ) noexcept;
};

// one additional position per member, using the same clocks and unison mix.
struct table_group_scan {
  const control_values& controls;
  table_step step;
  oscillator_bank::heads& positions;
  ramp amount;
};

} // namespace knf::dsp
