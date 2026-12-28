#pragma once

#include "knf/dsp/signal.hpp"

#include <array>
#include <complex>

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

class oversampler_2x {
  // relative phase fitted for the passband up to .445 of the host rate.
  static constexpr std::array taps{
      .113731233425643, .373455774804628, .646202196588545, .883324917086534
  };

public:
  static constexpr unsigned factor = 2;
  using point = double;
  using window = std::array<point, factor>;

  using side_input = halfband_leg<taps>;

private:
  halfband_leg<taps> input, output;

public:
  window up(double x) noexcept {
    return input.up(x);
  }

  double down(const std::array<double, factor>& y) noexcept {
    return output.down(y[0], y[1]);
  }

  static std::complex<double> response(double frequency, auto&& inner) noexcept {
    return halfband_response(taps, frequency, inner);
  }

  void clear_tiny_values() noexcept {
    input.clear_tiny_values();
    output.clear_tiny_values();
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

// centre the input difference on the sample entering a nonlinear stage.
// account for that same delay when plotting a wet/dry mix.
class oversampler_4x {
public:
  static constexpr unsigned factor = 4;

private:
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

  struct stages {
    halfband_leg<outer_taps> outer;
    halfband_leg<inner_taps> inner;

    std::array<double, factor> up(double x) noexcept {
      const auto [a, b] = outer.up(x);
      const auto [u, v] = inner.up(a);
      const auto [w, z] = inner.up(b);
      return {u, v, w, z};
    }

    void clear_tiny_values() noexcept {
      outer.clear_tiny_values();
      inner.clear_tiny_values();
    }
  };

public:
  using point = signal::sample_curve;

  // keep six samples instead of four overlapping triples. a filter
  // that needs only the slope pays nothing for the second difference.
  struct window {
    std::array<double, factor + 2> values;

    point operator[](unsigned i) const noexcept {
      return point::through(values[i], values[i + 1], values[i + 2]);
    }
  };

  // the centre sample is one substep behind. interpolate audio and
  // cutoff on the same clock, including the neighbouring differences.
  class side_input {
    stages input;
    double prior{}, centre{};

  public:
    window up(double x) noexcept {
      const auto [u, v, w, next] = input.up(x);
      const window result{{prior, centre, u, v, w, next}};
      prior = w;
      centre = next;
      return result;
    }

    void clear_tiny_values() noexcept {
      input.clear_tiny_values();
      clear_tiny(prior);
      clear_tiny(centre);
    }
  };

private:
  side_input input;
  stages output;
  nyquist_guard guard;
  converter_blend blend;

public:
  window up(double x) noexcept {
    return input.up(x);
  }

  double down(const std::array<double, factor>& y) noexcept {
    const double a = output.inner.down(y[0], y[1]);
    const double b = output.inner.down(y[2], y[3]);
    return guard.process(output.outer.down(a, b));
  }

  double finish(
      double raw, const std::array<double, factor>& wet, bool active, double step
  ) noexcept {
    const double filtered = down(wet);
    const double amount = blend.approach(active, step);
    return raw + amount * (filtered - raw);
  }

  // the same traversal around unity for an independently processed path.
  double through(double x) noexcept {
    const auto source = up(x);
    return down({source[0].value, source[1].value, source[2].value, source[3].value});
  }

  static std::complex<double> reference(double frequency) noexcept {
    return response(frequency, [](double) { return 1.; });
  }

  static std::complex<double> response(double frequency, auto&& run) noexcept {
    const auto core = [&](double f) { return std::polar(1., -signal::tau * f) * run(f); };
    const auto middle = [&](double f) { return halfband_response(inner_taps, f, core); };
    return nyquist_guard::response(frequency) *
           halfband_response(outer_taps, frequency, middle);
  }

  void clear_tiny_values() noexcept {
    input.clear_tiny_values();
    output.clear_tiny_values();
    guard.clear_tiny_values();
  }
};

} // namespace knf::dsp
