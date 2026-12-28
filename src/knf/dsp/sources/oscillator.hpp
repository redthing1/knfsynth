#pragma once

#include "knf/dsp/sources/slice.hpp"
#include "knf/dsp/sources/sync.hpp"
#include "knf/patch/module.hpp"

namespace knf::dsp {

struct classic_voice;
struct source_input;
struct source_output;

double tuned_hz(const control_values&, double reference) noexcept;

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
  double x{-1}, y{}, from{};
  table_passband pass{};
};

struct member_shift {
  ramp phase{};
  double lane{}, travel{};
  bool group{};
};

struct oscillator_state {
  double phase{}, side{.13}, sub{}, density{};
  table_position position{};
  double warp{}, skew{-1}, shape{-1};

  sync_filter sync{};

  void render(
      module_view,
      harmonic_state*,
      const render_slice&,
      const source_input*,
      source_output&,
      member_shift shift = {},
      bool clock_only = false
  ) noexcept;

private:
  void render_synced(
      const classic_voice&,
      const render_slice&,
      const source_input&,
      source_output&,
      ramp offset,
      bool clock_only
  ) noexcept;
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
  std::array<member, 1 + 2 * (limits::unison / 2)> members{};
  unsigned active{}, resumed{};
  double walk{};

public:
  void reset(phase_mode mode = phase_mode::reset, unsigned seed = 0) noexcept;
  void seek(table_position position) noexcept;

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
      double travel = 0,
      bool group = false
  ) noexcept;
};

} // namespace knf::dsp
