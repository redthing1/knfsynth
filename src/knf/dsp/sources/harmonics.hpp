#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/sources/sampled_cycle.hpp"
#include "knf/dsp/sources/trajectory.hpp"
#include "knf/dsp/sources/voice.hpp"
#include "knf/patch/module.hpp"

#include <algorithm>
#include <array>
#include <span>

namespace knf::dsp {

struct sync_delta;
struct sync_jump;

struct harmonic_state {
  harmonic_frames shape{};
  harmonic_frames::row base{}, delta{}, pace{}, levels{};
  double tilt{}, odd{}, morph{-1}, scale{};
  unsigned roll{}, last{}, only{};

  // two readers share the clock. each keeps just the harmonics on its side
  // of the split, so changing either gain never rebuilds the drawing.
  struct band {
    sampled_cycle<limits::harmonics> cycle;
    unsigned highest{};

    void prepare(std::span<const double> amplitudes, unsigned start) noexcept;
  };

  band lower, upper;
  static constexpr unsigned unset = limits::harmonics + 1;
  unsigned partition{unset};

  static unsigned count(double step) noexcept {
    return step > 0 ? unsigned(std::min(double(limits::harmonics), .46 / step))
                    : limits::harmonics;
  }

  void prepare(unsigned split) noexcept;
  void update(const control_values&, const harmonic_frames&, unsigned count) noexcept;
};

class harmonic_voice {
  // consecutive samples have independent recurrences. advancing a few at a time
  // keeps the sum in harmonic order and carries the same phase across the split.
  struct partial_sum {
    static constexpr unsigned width = 8;
    using lanes = std::array<double, width>;
    lanes current{}, coefficient{}, previous{};

    void start(unsigned lane, double phase) noexcept {
      current[lane] = signal::sine(phase);
      coefficient[lane] = 2 * signal::sine(phase + .25);
    }

    lanes add(std::span<const double> levels) noexcept {
      lanes value{};
      for (double level : levels) {
        for (unsigned i = 0; i < width; ++i) {
          value[i] += current[i] * level;
          const double next = coefficient[i] * current[i] - previous[i];
          previous[i] = current[i];
          current[i] = next;
        }
      }
      return value;
    }
  };

  std::span<const double> levels;
  unsigned split;
  double scale, low, top, spread, side_level;

public:
  harmonic_voice(const harmonic_state& wave, const control_values& m, double width) noexcept
      : levels(wave.levels.data(), wave.roll),
        split(std::min(unsigned(m.split()) - 1, wave.roll)), scale(wave.scale),
        low(m.low() * .01), top(m.top() * .01), spread(width),
        side_level(wave.only > 1 ? 0 : low) {}

  void render(
      unsigned frames, const auto& tick, sample_block& audio, sample_block& detail
  ) const noexcept {
    const auto detuned = [&](double p) { return side_level * signal::sine(p); };
    for (unsigned start = 0; start < frames; start += partial_sum::width) {
      partial_sum sum;
      std::array<phase_sample, partial_sum::width> samples;
      const unsigned n = std::min(partial_sum::width, frames - start);
      for (unsigned i = 0; i < n; ++i) {
        samples[i] = tick(start + i);
        sum.start(i, samples[i].main);
      }

      const auto lower = sum.add(levels.first(split));
      const auto upper = sum.add(levels.subspan(split));
      for (unsigned i = 0; i < n; ++i) {
        const double value = scale * (lower[i] * low + upper[i] * top);
        audio[start + i] = samples[i].mix(value, spread, detuned);
        detail[start + i] = float(upper[i] * scale * top * (1 - spread * .5) * samples[i].ring);
      }
    }
  }

  void project(
      harmonic_state&,
      const projected_cycle::voice&,
      double step,
      double side_rate,
      std::span<phase_sample>,
      source_output&
  ) const noexcept;
  sync_delta difference(const sync_jump&) const noexcept;
};

} // namespace knf::dsp
