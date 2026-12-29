#pragma once

#include "knf/dsp/signal.hpp"

namespace knf::dsp {

class cycle_gate {
  bool side{}, invert{}, armed{};
  unsigned quiet{}, count{1};
  double peak{}, older{}, previous{}, elapsed{};
  double target{}, residual{}, speed{};
  std::array<double, 4> transition{};

  // keep one clock for both channels. if the centre cancels, switch
  // to the side after a millisecond so ordinary crossings don't switch it.
  double reference(double centre, double difference, double rate) noexcept {
    double x = side ? difference : centre;
    const double other = side ? centre : difference;
    quiet = std::abs(x) < std::max(1e-12, .02 * std::abs(other)) ? quiet + 1 : 0;
    if (!active() || quiet >= .001 * rate) {
      quiet = 0;
      if (std::abs(other) > std::abs(x)) {
        side = !side;
        x = other;
      }
      if (std::abs(x) < 1e-12) {
        if (active()) {
          *this = {};
        }
        return 0;
      }
      peak = std::abs(x);
      invert = x < 0;
      armed = false;
    }

    peak = std::max(std::abs(x), peak * (1 - 50 / rate));
    return invert ? -x : x;
  }

  // locate the crossing inside the last sample. the second difference
  // bends the straight-line estimate towards a local sinusoid.
  double crossing(double x) const noexcept {
    const double slope = x - previous;
    const double t = x / slope;
    const double bend = std::clamp(.5 * (x + older) - previous, 0., -2 * previous);
    const double offset = t * bend / slope;
    return t + (2 * t - 1) * offset * (1 + 2 * offset) / 3;
  }

  double advance(double fraction, unsigned every, double rate) noexcept {
    if (++count >= every) {
      count = 0;
    }
    const double period = elapsed - fraction;
    elapsed = fraction;

    // a gate on very short cycles would fold its sidebands. converge
    // to the mean share between eight and four samples per cycle.
    const double depth = signal::smoothstep(signal::unit((period - 4) / 4));
    const double next = std::lerp(1. / every, double(count == 0), depth);

    // smooth the gain, never delay the audio. the triangle and four
    // poles trail by about four percent of a bass cycle. allow at least seven samples.
    const double delay = std::max(7., std::clamp(.04 * period, rate * .00014, rate * .0008));
    speed = 4 / (3 + delay);

    // integrate the edge through the triangle across this sample and the next.
    const double change = next - target;
    target = next;
    residual = -.5 * change * (1 - fraction) * (1 - fraction);
    return .5 * change * fraction * fraction;
  }

public:
  bool active() const noexcept {
    return peak != 0;
  }

  double step(double centre, double difference, double rate, unsigned every) noexcept {
    const double x = reference(centre, difference, rate);
    if (!active()) {
      return 0;
    }

    // leave the opening on Rest. count a return to the starting polarity
    // only after a real excursion to the other side.
    ++elapsed;
    double gain = target + residual;
    residual = 0;
    if (x < -.02 * peak) {
      armed = true;
    } else if (armed && x > 0) {
      gain += advance(crossing(x), every, rate);
      armed = false;
    }
    older = previous;
    previous = x;

    for (double& pole : transition) {
      signal::smooth(pole, gain, speed);
      gain = pole;
    }
    return gain;
  }
};

} // namespace knf::dsp
