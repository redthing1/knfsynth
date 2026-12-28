#pragma once

#include "knf/dsp/signal.hpp"

#include <array>
#include <complex>
#include <utility>

namespace knf::dsp {

inline void clear_tiny(double& value) noexcept {
  // tiny allpass limit cycles can linger on hosts that preserve subnormals.
  if (std::abs(value) < 1e-60) {
    value = 0;
  }
}

// the two allpass arms differ by half a sample. the modulator follows
// the same arms as the signal whose filter it controls.
template <std::size_t N> class halfband_leg {
  using memory = std::array<double, N>;
  memory state{};

  double phase(const memory& taps, unsigned side, double input) noexcept {
    for (unsigned i = side; i < N; i += 2) {
      const double output = state[i] + taps[i] * input;
      state[i] = input - taps[i] * output;
      input = output;
    }
    return input;
  }

public:
  std::array<double, 2> up(const memory& taps, double input) noexcept {
    return {phase(taps, 0, input), phase(taps, 1, input)};
  }

  double down(const memory& taps, double first, double second) noexcept {
    return .5 * (phase(taps, 1, first) + phase(taps, 0, second));
  }

  void clear_tiny_values() noexcept {
    for (auto& x : state) {
      clear_tiny(x);
    }
  }
};

template <std::size_t N> class halfband {
  halfband_leg<N> input, output;

public:
  double process(const std::array<double, N>& taps, double x, auto&& run) noexcept {
    const auto [a, b] = input.up(taps, x);
    const double first = run(a);
    const double second = run(b);
    return output.down(taps, first, second);
  }

  void clear_tiny_values() noexcept {
    input.clear_tiny_values();
    output.clear_tiny_values();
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

// centre the input difference on the sample entering a nonlinear stage.
// account for that same delay when plotting a wet/dry mix.
class oversampler_4x {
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

  halfband<6> outer;
  halfband<2> inner;
  double prior{}, centre{};

public:
  // the audio path computes a centred difference using one extra sample.
  class side_input {
    halfband_leg<6> outer;
    halfband_leg<2> inner;
    double centre{};

  public:
    std::array<double, 4> up(double x) noexcept {
      const auto [a, b] = outer.up(outer_taps, x);
      const auto [u, v] = inner.up(inner_taps, a);
      const auto [w, next] = inner.up(inner_taps, b);
      return {std::exchange(centre, next), u, v, w};
    }

    void clear_tiny_values() noexcept {
      outer.clear_tiny_values();
      inner.clear_tiny_values();
      clear_tiny(centre);
    }
  };

  double process(double input, auto&& run) noexcept {
    const auto step = [&](double next) {
      const double result = run(centre, .5 * (next - prior));
      prior = centre;
      centre = next;
      return result;
    };
    return outer.process(outer_taps, input, [&](double x) {
      return inner.process(inner_taps, x, step);
    });
  }

  static std::complex<double> response(double frequency, auto&& run) noexcept {
    const auto core = [&](double f) { return std::polar(1., -signal::tau * f) * run(f); };
    const auto middle = [&](double f) { return halfband_response(inner_taps, f, core); };
    return halfband_response(outer_taps, frequency, middle);
  }

  void clear_tiny_values() noexcept {
    outer.clear_tiny_values();
    inner.clear_tiny_values();
    clear_tiny(prior);
    clear_tiny(centre);
  }
};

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

} // namespace knf::dsp
