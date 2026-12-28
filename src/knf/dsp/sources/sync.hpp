#pragma once

#include "knf/dsp/signal.hpp"

#include <array>
#include <span>

namespace knf::dsp {

// report the last natural crossing as a fraction of the sample interval.
// zero means no crossing. a backwards clock leaves zero without retriggering.
inline double advance_phase(double& phase, double cycles) noexcept {
  const double start = phase;
  const double next = start + cycles;
  phase = signal::fraction(next);
  if (next >= 1 && cycles > 0) {
    return 1 - phase / cycles;
  }
  if (next <= 0 && cycles < 0 && (start > 0 || next <= -1)) {
    return phase ? 1 + (1 - phase) / cycles : 1;
  }
  return 0;
}

struct phase_reset {
  double before, after, wrap;
  phase_reset(
      double& phase, double step, double amount, double remaining, double origin = 0
  ) noexcept;
};

class sync_filter {
public:
  static constexpr unsigned taps = 32;
  static constexpr unsigned radius = 7;
  static constexpr double spacing = .60;
  using block = std::array<float, taps>;
  using probes = std::array<double, 2 * radius + 1>;

  void begin(double rate, bool fresh) noexcept {
    if (fresh) {
      mix = taps;
    }
    const double g = signal::pi * 5. / rate;
    reject = 2 * g / (1 + g);
  }

  bool active() const noexcept {
    return mix != 0;
  }

  float push(float sample) noexcept;
  void insert(double remaining, const probes& change) noexcept;
  void release(std::span<float>) noexcept;

private:
  block line{};
  unsigned mix{};
  double bias{}, reject{};

  float process(float sample) noexcept;
};

} // namespace knf::dsp
