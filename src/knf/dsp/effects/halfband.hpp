#pragma once

#include "knf/dsp/signal.hpp"

#include <array>
#include <complex>
#include <type_traits>

namespace knf::dsp {

inline void clear_tiny(double& value) noexcept {
  // tiny allpass limit cycles can linger on hosts that preserve subnormals.
  if (std::abs(value) < 1e-60) {
    value = 0;
  }
}

// the two allpass arms differ by half a sample. the modulator follows
// the same arms as the signal whose filter it controls.
template <const auto& taps> class halfband_leg {
  std::array<double, taps.size()> state{};

  double phase(unsigned side, double input) noexcept {
    for (unsigned i = side; i < taps.size(); i += 2) {
      const double output = state[i] + taps[i] * input;
      state[i] = input - taps[i] * output;
      input = output;
    }
    return input;
  }

public:
  std::array<double, 2> up(double input) noexcept {
    return {phase(0, input), phase(1, input)};
  }

  double down(double first, double second) noexcept {
    return .5 * (phase(1, first) + phase(0, second));
  }

  void clear_tiny_values() noexcept {
    for (auto& x : state) {
      clear_tiny(x);
    }
  }
};

// include both bands and their phase against a parallel dry path.
std::complex<double> halfband_response(
    const auto& taps, double frequency, auto&& inner
) noexcept {
  const auto step = std::polar(1., signal::pi * frequency);
  const auto delay = 1. / (step * step);
  const auto phase = [&](unsigned side) {
    std::complex<double> result = 1;
    for (unsigned i = side; i < taps.size(); i += 2) {
      result *= (taps[i] + delay) / (1. + taps[i] * delay);
    }
    return result;
  };

  const auto a = phase(0) * step;
  const auto b = phase(1);
  const auto base = b + a;
  const auto image = b - a;
  const double other = frequency - std::copysign(1., frequency);
  return .25 / step * (base * base * inner(.5 * frequency) - image * image * inner(.5 * other));
}

// a harmonic just above nyquist can still fold through the halfband
// transition. this elliptic low-pass covers that final sliver, with
// .04 dB ripple to .452 of the host rate and 56 dB stop-band rejection.
class nyquist_guard {
  static constexpr std::array numerator{
      .6478322754971399,
      3.220740491130022,
      6.423168412416548,
      6.423168412416548,
      3.220740491130022,
      .6478322754971399
  };
  static constexpr std::array denominator{
      1.,
      4.111073200644905,
      6.848004729437130,
      5.762182134046654,
      2.444822759676902,
      .4173995342818251
  };
  std::array<double, denominator.size() - 1> state{};

public:
  double process(double x) noexcept {
    const double y = numerator[0] * x + state[0];
    for (unsigned i = 1; i < state.size(); ++i) {
      state[i - 1] = numerator[i] * x - denominator[i] * y + state[i];
    }
    state.back() = numerator.back() * x - denominator.back() * y;
    return y;
  }

  static std::complex<double> response(double frequency) noexcept {
    const auto z = std::polar(1., -signal::tau * frequency);
    const auto evaluate = [&](const auto& taps) {
      std::complex<double> value{};
      for (auto tap = taps.rbegin(); tap != taps.rend(); ++tap) {
        value = *tap + z * value;
      }
      return value;
    };
    return evaluate(numerator) / evaluate(denominator);
  }

  void clear_tiny_values() noexcept {
    for (double& x : state) {
      clear_tiny(x);
    }
  }
};

// cross from the host clock to the converter only when the first wet
// signal enters the mix. a fresh note starts at the requested setting.
struct converter_blend {
  double amount = -1;

  double approach(bool active, double step) noexcept {
    const double target = active ? 1 : 0;
    amount = amount < 0 ? target : std::clamp(target, amount - step, amount + step);
    return amount;
  }
};

// both rates use the same converter. the circuit runs between the
// two halfbands or after the second, on its own clock.
template <unsigned steps> class oversampler {
  static_assert(steps == 2 || steps == 4);
  using pair = std::array<double, 2>;
  using quad = std::array<double, 4>;

  // minimise the half-sample phase error up to .456 and .24 of each input rate.
  static constexpr std::array outer_taps{
      .0647659185227983,
      .2297913258793681,
      .4332904913203809,
      .6256371881087516,
      .7886337275313802,
      .9301085739792700
  };
  static constexpr std::array inner_taps{.1349477896431418, .5796901410893522};

  using outer_leg = halfband_leg<outer_taps>;
  using inner_leg = halfband_leg<inner_taps>;

  // keep six samples instead of four overlapping triples.
  struct neighbourhood {
    std::array<double, 6> values;

    signal::sample_curve operator[](unsigned i) const noexcept {
      return signal::sample_curve::through(values[i], values[i + 1], values[i + 2]);
    }

    quad centres() const noexcept {
      return {values[1], values[2], values[3], values[4]};
    }
  };

  struct input_path {
    outer_leg outer;
    inner_leg inner;
    double prior{}, centre{};

    // the centre lags one substep so both neighbours are available.
    neighbourhood expand(const pair& x) noexcept {
      const auto [u, v] = inner.up(x[0]);
      const auto [w, next] = inner.up(x[1]);
      const neighbourhood result{{prior, centre, u, v, w, next}};
      prior = w;
      centre = next;
      return result;
    }

    neighbourhood up(double x) noexcept {
      return expand(outer.up(x));
    }

    void clear_tiny_values() noexcept {
      outer.clear_tiny_values();
      inner.clear_tiny_values();
      clear_tiny(prior);
      clear_tiny(centre);
    }
  };

  input_path input;
  outer_leg outer;
  inner_leg inner;
  nyquist_guard guard;
  converter_blend blend;

  double down(const quad& y) noexcept {
    const double a = inner.down(y[0], y[1]);
    const double b = inner.down(y[2], y[3]);
    return guard.process(outer.down(a, b));
  }

  double down(const pair& y) noexcept {
    // the two-step circuit has already run. keep its output in phase
    // with a four-step neighbour without two extra nonlinear solves.
    return down(input.expand(y).centres());
  }

public:
  static constexpr unsigned factor = steps;
  using point = std::conditional_t<steps == 2, double, signal::sample_curve>;
  using window = std::conditional_t<steps == 2, pair, neighbourhood>;
  using side_input = std::conditional_t<steps == 2, outer_leg, input_path>;

  window up(double x) noexcept {
    if constexpr (steps == 2) {
      return input.outer.up(x);
    } else {
      return input.up(x);
    }
  }

  static double dry(double x) noexcept {
    return x;
  }

  static double dry(signal::sample_curve x) noexcept {
    return x.value;
  }

  double finish(
      double raw, const std::array<double, steps>& wet, bool active, double step
  ) noexcept {
    const double filtered = down(wet);
    const double amount = blend.approach(active, step);
    return raw + amount * (filtered - raw);
  }

  // the same traversal around unity for an independently processed path.
  double through(double x) noexcept {
    return down(input.up(x).centres());
  }

  static std::complex<double> reference(double frequency) noexcept {
    return response(frequency, [](double) { return 1.; });
  }

  static std::complex<double> response(double frequency, auto&& run) noexcept {
    // evaluate the circuit on its own clock in each image band.
    const auto core = [&](double f) {
      return std::polar(1., -signal::tau * f) * run(f * (4 / steps));
    };
    const auto middle = [&](double f) { return halfband_response(inner_taps, f, core); };
    return nyquist_guard::response(frequency) *
           halfband_response(outer_taps, frequency, middle);
  }

  void clear_tiny_values() noexcept {
    input.clear_tiny_values();
    inner.clear_tiny_values();
    outer.clear_tiny_values();
    guard.clear_tiny_values();
  }
};

using oversampler_2x = oversampler<2>;
using oversampler_4x = oversampler<4>;

} // namespace knf::dsp
