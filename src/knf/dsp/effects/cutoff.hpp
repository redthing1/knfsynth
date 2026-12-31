#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/signal.hpp"

#include <array>
#include <optional>
#include <span>
#include <utility>

namespace knf::dsp {

inline constexpr double frequency_limit = .446;

inline double prewarp(double normalized) noexcept {
  return std::tan(signal::pi * std::min(normalized, frequency_limit));
}

struct cutoff_range {
  double low{1}, high{};
  double damping{}; // at the highest corner, even when the two move together

  void include(cutoff_range other) noexcept {
    low = std::min(low, other.low);
    if (other.high > high) {
      high = other.high;
      damping = other.damping;
    }
  }
};

// a host buffer can split a control interval. keep the remaining travel
// with the circuit and start the first attack directly at its pitch.
enum class ramp_scale { linear, pitch };

template <ramp_scale scale> class filter_ramp {
  double target{}, value{}, step{};
  unsigned left{};
  bool initialized{};

  void settle() noexcept {
    initialized = true;
    value = target;
    left = 0;
  }

public:
  bool operator==(const filter_ramp&) const noexcept = default;

  void set(double next, double rate) noexcept {
    if (initialized && target == next) {
      return;
    }
    target = next;
    if (!initialized || value == next) {
      settle();
      return;
    }
    left = std::min(quantum, unsigned(rate * .0015));
    if constexpr (scale == ramp_scale::pitch) {
      step = std::exp2(std::log2(target / value) / left);
    } else {
      step = (target - value) / left;
    }
  }

  void resume(double from) noexcept {
    if (initialized && value != from) {
      target = from;
      settle();
    }
  }

  bool moving() const noexcept {
    return left != 0;
  }

  void sleep() noexcept {
    initialized = false;
    left = 0;
  }

  double next() noexcept {
    // a hit can wake this block or arrive with a new target on the next.
    if (!initialized) {
      settle();
    } else if (left) {
      --left;
      if (!left) {
        value = target;
      } else if constexpr (scale == ramp_scale::pitch) {
        value *= step;
      } else {
        value += step;
      }
    }
    return value;
  }
};

// two alternating sweeps can recur across a stack of parts. only the
// prewarped frequencies are shared, never the resonance or filter history.
class cutoff_sweeps {
  using motion = filter_ramp<ramp_scale::pitch>;

  struct row {
    motion start, end;
    std::array<double, quantum> values{};
    std::size_t count{};
    bool shared{};

    std::span<const double> read(motion& pitch, std::size_t frames) noexcept {
      // a partial host block must leave each ramp at its own next sample.
      if (count != frames) {
        for (std::size_t i = 0; i < frames; ++i) {
          values[i] = prewarp(pitch.next());
        }
        count = frames;
        end = pitch;
      } else {
        pitch = end;
      }
      return std::span(values).first(frames);
    }
  };

  std::array<row, 2> recent;
  unsigned next{};

public:
  std::span<const double> prepare(motion& pitch, std::size_t frames) noexcept {
    if (!pitch.moving() || !frames || frames > quantum) {
      return {};
    }
    for (auto& path : recent) {
      if (path.start == pitch) {
        path.shared = true;
        return path.read(pitch, frames);
      }
    }

    // skip the work on a miss unless recent paths had multiple readers.
    auto& path = recent[next];
    next = (next + 1) % recent.size();
    path.start = pitch;
    path.count = 0;
    if (std::exchange(path.shared, false)) {
      return path.read(pitch, frames);
    }
    return {};
  }
};

struct cutoff_state {
  filter_ramp<ramp_scale::pitch> pitch;
  std::optional<double> depth;
  double driven{};
};

// a filter reads the driver on the note clock. oversampled models interpolate
// its voltage alongside the input, before the exponential pitch conversion.
class cutoff_motion {
  std::span<const float> input;
  double minimum, amount, slew;
  double lower{}, upper{};
  cutoff_state& state;
  cutoff_range* range;

public:
  double base;
  bool detached{};

  cutoff_motion(
      double normalized,
      double rate,
      double semitones,
      cutoff_state& state,
      std::span<const float> driver,
      cutoff_range* measured
  ) noexcept
      : input(driver), minimum(18 / rate), amount(semitones / 12), state(state),
        range(measured) {
    if (connected()) {
      state.driven = normalized;
      if (!state.depth) {
        state.depth = amount;
      }
    } else {
      state.depth = 0;
      if (state.driven) {
        // let the pitch ramp return from the last modulated cutoff.
        state.pitch.resume(std::exchange(state.driven, 0.));
        detached = true;
      }
    }

    state.pitch.set(normalized, rate);
    retune(normalized);
    slew = *state.depth == amount ? 0 : 1 - std::exp(-4000 / rate);
  }

  void sleep() noexcept {
    state.pitch.sleep();
  }

  // update the base once per sample, before the driver at each substep.
  bool advance() noexcept {
    const double value = state.pitch.next();
    if (value == base) {
      return false;
    }
    retune(value);
    return true;
  }

  bool connected() const noexcept {
    return !input.empty();
  }

  std::span<const double> prewarped(cutoff_sweeps* sweeps, std::size_t frames) noexcept {
    if (!sweeps || connected()) {
      return {};
    }
    return sweeps->prepare(state.pitch, frames);
  }

  double next() noexcept {
    auto& depth = *state.depth;
    const double sample = input.front();
    input = input.subspan(1);
    if (slew) {
      signal::smooth(depth, amount, slew);
    }
    return sample * depth;
  }

  double tune(const signal::sample_curve& p) const noexcept {
    // a central difference at 4x shrinks the half-step by cos(pi*f/4)
    // at f cycles per host sample. compensate near the top of the passband.
    const double step = .5 * (17. / 16) * p.slope;
    const double bend = .25 * p.curvature;
    // bound all three triangle supports before evaluating either stop.
    const double radius = 2 * std::abs(step) + 4 * std::abs(bend);
    const bool inside = p.value - radius > lower && p.value + radius < upper;
    const auto hz = [&](double value, double slope) {
      if (inside) {
        return base * std::exp2(value);
      }
      const signal::sample_curve point{value, slope, bend};
      const double shift = point.clamped(lower, upper);
      if (shift <= lower) {
        return minimum;
      }
      if (shift >= upper) {
        return frequency_limit;
      }
      return base * std::exp2(shift);
    };

    // exp2 adds new sidebands after the stops. averaging in Hz puts
    // a zero at the first image without another circuit solve.
    const double left = hz(p.value - step - bend, step + 2 * bend);
    const double mid = hz(p.value, step);
    const double right = hz(p.value + step - bend, step - 2 * bend);
    return record(.25 * (left + 2 * mid + right));
  }

private:
  void retune(double normalized) noexcept {
    base = normalized;
    if (connected()) {
      lower = std::log2(minimum / base);
      upper = std::log2(frequency_limit / base);
    }
  }

  double record(double at) const noexcept {
    state.driven = at;
    if (range) {
      range->include({at, at});
    }
    return at;
  }
};

} // namespace knf::dsp
