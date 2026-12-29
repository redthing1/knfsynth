#pragma once

#include "knf/dsp/sources/slice.hpp"
#include "knf/patch/material.hpp"

namespace knf::dsp {

struct source_output;

struct contact_controls {
  double time, spacing, pitch, touch;

  contact_controls(const control_values&, double reference_hz, double duration) noexcept;
};

// the editor and the sounding point use the same clocks and pitch trajectory.
struct contact_shape {
  double rise, decay, level, pitch, bend, sweep, width, touch;
  double edge, margin;

  contact_shape(const contact_point&, const contact_controls&, double rate) noexcept;
  double envelope(double elapsed_ms) const noexcept;
  double frequency(double elapsed_ms) const noexcept;
  double gain(double elapsed_ms) const noexcept;
  double cycles(double elapsed_ms) const noexcept;
};

class contact_source {
  struct tap {
    contact_point point;
    double phase{}, grain{}, level{}, touch{};
    bool active{}, pending{};
  };

  std::array<tap, limits::contacts> taps{};
  unsigned size{};
  std::uint32_t address{};
  double fraction{};
  double expected{-1}, offset{}, interval{}, end{}, spacing{1};
  std::uint64_t frames{};

  double position() const noexcept {
    return offset + double(frames) * interval;
  }

  void place(double origin, double factor) noexcept;
  void strike(const contact_pattern&, const control_values&, double at, double step) noexcept;
  void render_tap(
      unsigned row, const contact_controls&, const render_slice&, source_output&, bool listen
  ) noexcept;

public:
  void reset(phase_mode, unsigned) noexcept {
    expected = -1;
  }

  double render(
      const control_values&,
      const contact_pattern&,
      const render_slice&,
      source_output&,
      unsigned mask
  ) noexcept;
};

} // namespace knf::dsp
