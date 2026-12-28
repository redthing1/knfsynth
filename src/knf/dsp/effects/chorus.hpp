#pragma once

#include "knf/dsp/signal.hpp"

#include <memory>

namespace knf::dsp {

// the editor samples this same sweep in milliseconds. delay is the
// shortest path, depth the excursion either side of its centre.
struct chorus_sweep {
  static constexpr unsigned voices = 3;
  static constexpr double spacing = 2.5;
  double time{}, depth{}, spread{};

  chorus_sweep() = default;

  explicit chorus_sweep(const control_values& m) noexcept
      : time(m.time()), depth(m.depth()), spread(m.spread() * .0025) {}

  bool operator==(const chorus_sweep&) const = default;

  double start(unsigned voice) const noexcept {
    return time + voice * spacing;
  }

  static constexpr double longest = port(module_kind::chorus, "time")->maximum +
                                    2 * port(module_kind::chorus, "depth")->maximum +
                                    (voices - 1) * spacing;

  double delay(unsigned voice, double phase, bool right) const noexcept {
    const double offset = (right ? spread : -spread) + double(voice) / voices;
    return start(voice) + depth * (1 + signal::sine(phase + offset));
  }
};

struct chorus_settings {
  chorus_sweep sweep;
  double rate{}, high_pass{}, feedback{}, stack{}, dry{}, wet{};

  chorus_settings() = default;
  chorus_settings(const control_values&, double sample_rate) noexcept;
  bool operator==(const chorus_settings&) const = default;
  void approach(const chorus_settings&, double travel, double blend) noexcept;
};

class chorus {
  struct line {
    std::unique_ptr<float[]> history;
    double low{};
    line();
  };

  line left, right;
  unsigned head{}, filled{};
  double phase{};
  chorus_settings current;

  double tap(const line&, double samples) const noexcept;
  void process(line&, float& sample, bool right, double ms) const noexcept;

public:
  void reset() noexcept;
  void run(
      const control_values&, double sample_rate, std::span<float> l, std::span<float> r
  ) noexcept;

  double position() const noexcept {
    return phase;
  }
};

} // namespace knf::dsp
