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

// the even and odd allpass paths differ by half an input sample.
// reverse the paths on the way back to align the two outputs.
template <std::size_t N> class halfband {
  using memory = std::array<double, N>;
  memory up{}, down{};

  static double phase(const memory& taps, memory& state, unsigned side, double input) noexcept {
    for (unsigned i = side; i < N; i += 2) {
      const double output = state[i] + taps[i] * input;
      state[i] = input - taps[i] * output;
      input = output;
    }
    return input;
  }

public:
  double process(const memory& taps, double input, auto&& run) noexcept {
    const double first = run(phase(taps, up, 0, input));
    const double second = run(phase(taps, up, 1, input));
    return .5 * (phase(taps, down, 1, first) + phase(taps, down, 0, second));
  }

  void clear_tiny_values() noexcept {
    for (unsigned i = 0; i < N; ++i) {
      clear_tiny(up[i]);
      clear_tiny(down[i]);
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

} // namespace knf::dsp
