#pragma once

#include "knf/dsp/sources/playback.hpp"
#include "knf/dsp/sources/slice.hpp"
#include "knf/dsp/sources/sync.hpp"
#include "knf/patch/module.hpp"

#include <algorithm>

namespace knf::dsp {

template <typename Wave> struct oscillator_voice;
class classic_wave;
struct source_input;
struct source_output;
struct table_group_scan;
struct table_workspace;

constexpr bool has_ratio(module_kind kind) noexcept {
  return catalog::positions[unsigned(param::ratio)][unsigned(kind)] < limits::ports;
}

double tuned_hz(const control_values&, double reference) noexcept;

struct oscillator_rates {
  double step, spread, side_rate;

  oscillator_rates(const control_values& m, double hz, double rate) noexcept
      : step(std::clamp(hz / rate, 0., .466)), spread(m.width() * .01),
        side_rate(step * (1 + spread * .0148)) {}
};

struct harmonic_state {
  harmonic_frames shape{};
  std::array<double, limits::harmonics> base{}, delta{}, levels{};
  double tilt{}, odd{}, morph{-1}, scale{};
  unsigned roll{};

  void update(const control_values&, const harmonic_frames&, unsigned count) noexcept;
};

struct table_passband {
  float hz{}, gain{};
  unsigned full{}, upper{};
};

struct table_position {
  double x{-1}, y{}, from{}, odd{};
  table_passband pass{};
};

enum class table_output { all, split, group };

struct member_shift {
  ramp phase{};
  double lane{}, travel{};
  table_output read{};
  unsigned slot{};
};

// only the scan positions differ. the outgoing and returning signals have
// independent sums so a crossfade sees the same rounding as a single read.
struct table_frame {
  table_step step{};
  table_output read{};
  const table_group_scan* group{};
  source_output* home{};
  source_output* group_home{};
};

struct formant_state {
  double centre{}, sigma{}, peak{}, core{};
};

// each member reads the same sources and control motion but keeps its own clock.
struct oscillator_source {
  module_view model;
  harmonic_state* harmonics;
  const classic_wave* classic;
  const source_input* input;
  table_frame table{};
};

enum class member_mode { centre, clock, pair };

struct oscillator_state {
  double phase{}, side{.13}, sub{}, density{};
  table_position position{};
  double warp{};

  sync_filter sync{};
  formant_state formant{};

  void render(
      const oscillator_source&,
      const render_slice&,
      source_output&,
      member_shift shift = {},
      member_mode mode = member_mode::centre
  ) noexcept;

private:
  struct sync_block {
    const render_slice& slice;
    const source_input& input;
    source_output& out;
    ramp offset;
    bool clock_only;
  };

  template <typename Wave>
  void render_synced(const oscillator_voice<Wave>&, sync_block) noexcept;
};

struct unison_layout {
  struct position {
    double cents, phase, pan, lane;
  };

  explicit unison_layout(const control_values& m, double cursor = -1) noexcept;
  position placement(unsigned slot) const noexcept;
  static double spacing_for(double distance, double tuning) noexcept;

  unsigned first() const noexcept {
    return 1 - count % 2;
  }

  unsigned end() const noexcept {
    return first() + count;
  }

  unsigned count;
  double gain, detune, scatter, stereo, spacing, wander, position_in_walk;
};

class oscillator_bank {
  struct member {
    oscillator_state oscillator;
    double level{}, balance{}, offset{};
  };

  // slot zero supplies the sync clock even when only pairs are audible.
  static constexpr auto slots = 1 + 2 * (limits::unison / 2);
  std::array<member, slots> members{};
  unsigned active{}, resumed{};
  double walk{}, skew{-1}, shape{-1};

public:
  void reset(phase_mode mode = phase_mode::reset, unsigned seed = 0) noexcept;
  using heads = std::array<table_position, slots>;
  void seek(table_position position) noexcept;
  void seek(const heads& positions) noexcept;
  void remember(heads& positions) const noexcept;

  double wander_cursor() const noexcept {
    return walk;
  }

  table_position position() const noexcept {
    return members.front().oscillator.position;
  }

  void render(
      module_view,
      harmonic_state*,
      const render_slice&,
      const source_input*,
      source_output&,
      table_frame = {}
  ) noexcept;
};

// one additional position per member, using the same clocks and unison mix.
struct table_group_scan {
  const control_values& controls;
  table_step step;
  oscillator_bank::heads& positions;
  source_output& out;
  table_workspace* workspace{};
};

} // namespace knf::dsp
