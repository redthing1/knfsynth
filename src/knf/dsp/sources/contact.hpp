#pragma once

#include "knf/dsp/sources/slice.hpp"
#include "knf/patch/material.hpp"

namespace knf::dsp {

struct source_output;

// A drawing starts with the spacing of its attacks. Leave enough travel
// to cross both edges, including a ridge placed by hand.
constexpr double ridge_position(double at, double last, double place) noexcept {
  if (place > 0) {
    return place < .5 ? .5 : place;
  }
  return last ? 6 + 88 * (at / last) : 50;
}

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
    double phase{}, grain{}, level{}, touch{}, strength{1};
    std::uint8_t direction{};
    bool active{}, pending{};
  };

  std::array<tap, limits::contacts> taps{};

  // One outgoing attack per ridge can finish across a reversal. The
  // downstream resonator keeps its own, much longer history.
  struct ridge {
    tap outgoing{};
    // A third crossing retires the oldest attack at the exact crossing
    // sample. Its short fade can straddle the end of the host buffer.
    static constexpr unsigned release = 32;
    std::array<float, release> tail{};
    unsigned remaining{};
    double centre{};
    int side{};
  };

  std::array<ridge, limits::contacts> ridges{};
  double hand{};
  bool raking{};
  unsigned pressed{};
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
      tap&,
      unsigned row,
      const contact_controls&,
      const render_slice&,
      source_output&,
      bool listen,
      unsigned retire_at = ~0u
  ) noexcept;

  void cross(
      const control_values&,
      const contact_pattern&,
      const contact_controls&,
      const render_slice&,
      source_output&,
      unsigned mask
  ) noexcept;

public:
  void reset(phase_mode, unsigned) noexcept {
    expected = -1;
    pressed = 0;
  }

  void press(unsigned rows) noexcept {
    pressed = rows;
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
