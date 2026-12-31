#pragma once

#include "knf/dsp/effects/stereo.hpp"
#include "knf/dsp/signal.hpp"

#include <memory>

namespace knf::dsp {

// the editor samples this same sweep in milliseconds. delay is the
// shortest path, depth the excursion either side of its centre.
struct chorus_sweep {
  static constexpr unsigned trio = 3, ensemble = 2 * trio;
  static constexpr unsigned period = 128;
  static constexpr double spacing = 2.5;
  using positions = std::array<double, ensemble>;
  double time{}, depth{}, spread{};

  chorus_sweep() = default;

  explicit chorus_sweep(const control_values& m) noexcept
      : time(m.time()), depth(m.depth()), spread(m.spread() * .0025) {}

  bool operator==(const chorus_sweep&) const = default;

  static unsigned voices(const control_values& m) noexcept {
    return m.type() == 2 ? ensemble : m.type() ? trio : 1;
  }

  static constexpr double longest = port(module_kind::chorus, "time")->maximum +
                                    2 * port(module_kind::chorus, "depth")->maximum +
                                    (trio - 1) * spacing;

  double start(unsigned voice, unsigned count) const noexcept {
    // Uneven spacing avoids a bank of equally spaced notches at low depth.
    constexpr positions offsets{0, .73, 1.91, 2.57, 4.09, (trio - 1) * spacing};
    return time + (count == ensemble ? offsets[voice] : voice * spacing);
  }

  double delay(unsigned voice, double phase, bool right) const noexcept {
    const double offset = (right ? spread : -spread) + double(voice) / trio;
    return start(voice, trio) + depth * (1 + signal::sine(phase + offset));
  }

  positions pairs(double cycles, bool right) const noexcept;
};

struct chorus_settings {
  chorus_sweep sweep;
  double rate{}, high_pass{}, feedback{}, trio{}, ensemble{}, trim{};
  stereo_levels gain;

  chorus_settings() = default;
  chorus_settings(const control_values&, double sample_rate, double bpm) noexcept;
  bool operator==(const chorus_settings&) const = default;
};

class chorus {
  struct line {
    std::unique_ptr<float[]> history;
    std::array<double, 2> low{};
    line();
  };

  line left, right;
  unsigned head{}, filled{}, turn{};
  double phase{};
  chorus_settings current;

  double tap(const line&, double samples) const noexcept;
  double process(line&, float sample, bool right, double ms) const noexcept;

public:
  void reset() noexcept;
  void run(const control_values&, double sample_rate, stereo_block, double bpm = 0) noexcept;

  double position() const noexcept {
    return current.ensemble ? turn + phase : phase;
  }
};

} // namespace knf::dsp
