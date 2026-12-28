#pragma once

#include "knf/dsp/effects/cutoff.hpp"
#include "knf/dsp/effects/halfband.hpp"

#include <span>

namespace knf::dsp {

inline constexpr double resonance_tail_ms = 64;

// peak inverse power gain minus unity. no logarithms in the signal path.
struct filter_peaks {
  double input{}, cells{};
  cutoff_range range{};

  void include(filter_peaks other) noexcept {
    input = std::max(input, other.input);
    cells = std::max(cells, other.cells);
    range.include(other.range);
  }
};

template <std::size_t N> struct resonant_filter {
  std::array<double, N> state{};
  unsigned quiet{};

  double energy() const noexcept {
    double result = 0;
    for (double x : state) {
      result += x * x;
    }
    return result;
  }

  // a note can ring until its amp closes. on a shared bus, pass the
  // sample rate to release the oscillator after the last input dies away.
  void run(
      std::span<float> audio,
      double gain,
      double mix,
      double idle_rate,
      auto&& process,
      auto&& reset
  ) noexcept {
    const auto hold = unsigned(idle_rate * .04);
    const auto stop = unsigned(idle_rate * resonance_tail_ms * .001);

    for (auto& sample : audio) {
      const double input = sample;
      quiet = stop && std::abs(input) < 1e-7 ? quiet + 1 : 0;
      if (stop && quiet >= stop) {
        if (quiet == stop) {
          reset();
        }
        quiet = stop;
        sample = float((1 - mix) * input);
        continue;
      }

      const double before = quiet > hold ? energy() : 0;
      const double output = process(input);
      sample = float(input + mix * (gain * output - input));

      if (quiet > hold) {
        // remove energy from the actual loop. a new note partway through
        // the release must never uncover a still-running oscillator.
        const double after = energy();
        const double limit = after > before ? std::sqrt(before / after) : 1;
        const double release = limit * (1 - 660 / idle_rate);
        for (double& x : state) {
          x *= release;
        }
      }
    }
    for (double& x : state) {
      clear_tiny(x);
    }
  }
};

} // namespace knf::dsp
