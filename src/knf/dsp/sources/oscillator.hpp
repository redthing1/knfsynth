#pragma once

#include "knf/dsp/sources/slice.hpp"
#include "knf/patch/module.hpp"

namespace knf::dsp {

struct source_input;
struct source_output;

struct harmonic_state {
  harmonic_frames shape{};
  std::array<double, limits::harmonics> base{}, delta{}, levels{};
  double tilt{}, odd{}, morph{-1}, scale{};
  unsigned roll{};

  void update(const control_values&, const harmonic_frames&, unsigned count) noexcept;
};

struct oscillator_state {
  double phase{}, side{.13}, sub{}, density{};
  double position{-1}, warp{}, skew{-1}, shape{-1};

  bool advance(double cycles, double sync) noexcept;
  void render(
      module_view,
      harmonic_state*,
      const render_slice&,
      const source_input*,
      source_output&,
      ramp shift = {},
      bool clock_only = false
  ) noexcept;
};

struct unison_layout {
  struct position {
    double cents, phase, pan;
  };

  explicit unison_layout(const control_values& m) noexcept;
  position placement(unsigned slot) const noexcept;

  unsigned first() const noexcept {
    return 1 - count % 2;
  }

  unsigned end() const noexcept {
    return first() + count;
  }

  unsigned count;
  double gain, detune, scatter, stereo;
};

class oscillator_bank {
  struct member {
    oscillator_state oscillator;
    double level{}, balance{}, offset{};
  };

  // slot zero supplies the sync clock even when only pairs are audible.
  std::array<member, 1 + 2 * (limits::unison / 2)> members{};
  unsigned active{}, resumed{};

public:
  void reset(phase_mode mode = phase_mode::reset, unsigned seed = 0) noexcept;
  void seek(double position) noexcept;

  double position() const noexcept {
    return members.front().oscillator.position;
  }

  void render(
      module_view, harmonic_state*, const render_slice&, const source_input*, source_output&
  ) noexcept;
};

} // namespace knf::dsp
