#pragma once

#include <algorithm>

namespace knf::dsp {

// read three stages of one ladder without changing the feedback path.
// audio and the complex response use the same taps and polarity.
class ladder_output {
  double position{2}, bend{};

  template <typename Value>
  Value mix(Value second, Value third, Value fourth, Value curvature) const noexcept {
    if (position < 0) {
      return (1 + position) * second + bend * curvature;
    }
    if (position > 2) {
      return fourth + bend * curvature;
    }
    if (position == 1) {
      return third;
    }
    return position < 1 ? second + position * (third - second)
                        : third + (position - 1) * (fourth - third);
  }

public:
  ladder_output() = default;

  ladder_output(double tap, double loop, double onset = 4) noexcept : position(tap) {
    // curvature is s² times the last tap, in units of cutoff. match the
    // band to unity with an open loop, then to the ringing fourth stage.
    if (tap < 0) {
      const double gain = std::max(1., onset / (1 + loop * (1 - 1 / onset)));
      bend = tap * gain;
    } else if (tap > 2) {
      // at halfway to Dip the null is one analogue octave above cutoff.
      bend = (tap - 2) * (tap - 2);
    }
  }

  template <typename Value>
  Value buffered(Value second, Value third, Value fourth) const noexcept {
    if (position == 2) {
      return fourth;
    }
    return mix(second, third, fourth, second - 2. * third + fourth);
  }

  template <typename Value>
  Value diode(Value second, Value third, Value fourth) const noexcept {
    if (position == 2) {
      return fourth;
    }

    // the loaded junctions see 1+3s+s² and 1+s relative to the last
    // current. take their means for the taps and scale s by sqrt(2).
    const auto curvature = .5 * (second - 3. * third + 2. * fourth);
    return mix((second + third + fourth) / 3., .5 * (third + fourth), fourth, curvature);
  }
};

} // namespace knf::dsp
