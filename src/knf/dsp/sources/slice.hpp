#pragma once

#include <cstdint>
#include <limits>

namespace knf::dsp {

struct ramp {
  double start{}, step{};

  bool operator==(const ramp&) const = default;

  double operator()(unsigned i) const noexcept {
    return start + i * step;
  }
};

struct render_slice {
  double rate, hz, age_ms;
  unsigned frames;
  unsigned elapsed{}, remaining{};
  double duration{1.};
  double bpm{};
  std::int64_t frame{};
  double gate_ms{std::numeric_limits<double>::infinity()};

  // a MIDI event or host buffer can split a control interval. the ramp
  // must still reach its destination on the original sample.
  ramp ramp_to(double& current, double target) const noexcept {
    const ramp result{current, (target - current) / (frames + remaining)};
    current = remaining ? result(frames) : target;
    return result;
  }
};

} // namespace knf::dsp
