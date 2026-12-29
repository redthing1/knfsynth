#pragma once

#include "knf/dsp/sources/curve_table.hpp"
#include "knf/dsp/sources/edges.hpp"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <span>

namespace knf::dsp {

// skew moves the point dividing the rising and falling halves of a cycle.
// the same geometry gives the triangle peak and the bent sine's two slopes.
struct cycle_bend {
  double width, sine_slope, dc, threshold;
  double triangle_slope, saw_slope;

  static cycle_bend at(double w) noexcept {
    // a split warp ramp can miss the pure sine stop by a few ulps.
    if (std::abs(w - .5) < 1e-12) {
      w = .5;
    }
    const double product = w * (1 - w);
    return {
        w,
        signal::pi * (1 / w - 1 / (1 - w)),
        (4 * w - 2) / signal::pi,
        curve_table<false>::threshold(w),
        2 / product,
        2 * (.5 - w) / product
    };
  }

  double position(double p, double scale) const noexcept {
    const double distance = p < width ? p : 1 - p;
    const double length = p < width ? width : 1 - width;
    return scale * distance / length;
  }
};

template <bool fold> class curved_wave {
  using table = curve_table<fold>;

public:
  static double cycle(double p, const cycle_bend& bend, const auto& sinusoid) noexcept {
    if constexpr (fold) {
      return sinusoid(p + (.235 / .93) * (bend.width - .035) * sinusoid(3 * p));
    }
    const double t = bend.position(p, .5);
    return sinusoid(p < bend.width ? t : 1 - t) - bend.dc;
  }

private:
  // shared across voices. construction is independent of the startup
  // order of the shared sine table.
  inline static const table limited{[](double p, double w) {
    return cycle(p, cycle_bend::at(w), [](double phase) {
      return std::sin(signal::tau * phase);
    });
  }};

  template <bool local>
#if defined(NDEBUG) && __has_cpp_attribute(gnu::always_inline)
  // the edge scale depends only on pitch. hoist it out of the sample loop.
  [[gnu::always_inline]]
#endif
  static double direct(double p, double step, const cycle_bend& bend) noexcept {
    if constexpr (fold) {
      return cycle(p, bend, signal::sine);
    }

    const double value =
        cycle(p, bend, [](double phase) { return signal::sine.wrapped(phase); });
    const double split = signal::fraction(p - bend.width);
    const double correction = edges.periodic<local>(p, step, 0, bend.sine_slope) +
                              edges.periodic<local>(split, step, 0, bend.sine_slope);
    return value + correction;
  }

  static double threshold(const cycle_bend& bend) noexcept {
    return fold ? table::threshold(bend.width) : bend.threshold;
  }

  template <bool local>
  static double sample(
      double phase, double step, const cycle_bend& bend, const typename table::cursor& pitch
  ) noexcept {
    if (!fold && bend.width == .5) {
      return signal::sine.wrapped(phase);
    }
    const double start = threshold(bend);
    if (step <= start) {
      return direct<local>(phase, step, bend);
    }

    const double band = limited(phase, pitch, bend.width);
    if (step >= 1.25 * start) {
      return band;
    }
    const double base = direct<local>(phase, step, bend);
    return base + 4 * (step / start - 1) * (band - base);
  }

public:
  template <bool local, std::size_t n>
  static void render(
      std::span<double, n> phase, double step, const cycle_bend* bends
  ) noexcept {
    const typename table::cursor pitch(step);
    if constexpr (n == std::dynamic_extent) {
      const auto& first = bends[0];
      const auto& last = bends[phase.size() - 1];
      if (!fold && first.width == .5 && last.width == .5) {
        for (auto& p : phase) {
          p = signal::sine.wrapped(p);
        }
        return;
      }

      // the onset rises towards half width. the endpoints bound the whole
      // ramp unless it crosses the middle, where the pure sine takes over.
      const auto [low, high] = std::minmax({threshold(first), threshold(last)});
      if (step <= low) {
        for (unsigned i = 0; i < phase.size(); ++i) {
          phase[i] = direct<local>(phase[i], step, bends[i]);
        }
        return;
      }

      const bool same_side = (first.width - .5) * (last.width - .5) > 0;
      if ((fold || same_side) && step >= 1.25 * high) {
        for (unsigned i = 0; i < phase.size(); ++i) {
          phase[i] = limited(phase[i], pitch, bends[i].width);
        }
        return;
      }
    }

    for (unsigned i = 0; i < phase.size(); ++i) {
      phase[i] = sample<local>(phase[i], step, bends[i], pitch);
    }
  }
};

} // namespace knf::dsp
