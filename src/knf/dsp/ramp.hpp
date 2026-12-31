#pragma once

namespace knf::dsp {

struct ramp {
  double start{}, step{};

  bool operator==(const ramp&) const = default;

  double operator()(unsigned i) const noexcept {
    return start + i * step;
  }

  // split control intervals still reach the destination on the original sample.
  static ramp to(double& current, double target, unsigned frames, unsigned remaining) noexcept {
    const ramp result{current, (target - current) / (frames + remaining)};
    current = remaining ? result(frames) : target;
    return result;
  }
};

} // namespace knf::dsp
