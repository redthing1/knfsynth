#pragma once

#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/sampled_cycle.hpp"

#include <array>

namespace knf::dsp {

// one contour per source. the two ends of a density ramp share one transform.
// pitch, gain and phase are applied later and never invalidate this spectrum.
struct pulse_spectrum {
  static constexpr unsigned capacity = 1024;

  struct motion {
    double bend, detail, start, end;

    bool operator==(const motion&) const = default;
  };

  struct harmonic {
    float cosine, sine, delta_cosine, delta_sine;
  };

  std::array<harmonic, capacity / 2> harmonics;

  static constexpr double shoulder = .465;
  static constexpr double stop = .498;

  struct band {
    double rate, mix;
    unsigned count, full;

    double taper(unsigned k) const noexcept {
      return signal::smoothstep(signal::unit((stop - k * rate) / (stop - shoulder)));
    }
  };

  bool begin(motion next) noexcept {
    if (last == next) {
      return false;
    }
    last = next;
    active = {};
    return true;
  }

  void reconstruct(band pitch) noexcept;

  double read(double phase, double t) const noexcept {
    return last.start == last.end ? base(phase) : base.blend(phase, delta, t);
  }

private:
  motion last{};
  band active{};
  sampled_cycle<capacity / 2 - 1> base, delta;
};

} // namespace knf::dsp
