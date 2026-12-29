#pragma once

#include "knf/dsp/block.hpp"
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
  std::array<double, limits::harmonics> base{}, delta{}, levels{};
  double tilt{}, odd{}, morph{-1}, scale{};
  unsigned roll{};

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
  double scale, low, top, spread;

public:
  harmonic_voice(const harmonic_state& wave, const control_values& m, double width) noexcept
      : levels(wave.levels.data(), wave.roll),
        split(std::min(unsigned(m.split()) - 1, wave.roll)), scale(wave.scale),
        low(m.low() * .01), top(m.top() * .01), spread(width) {}

  void render(
      unsigned frames, const auto& tick, sample_block& audio, sample_block& detail
  ) const noexcept {
    const auto detuned = [&](double p) { return low * signal::sine(p); };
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

  sync_delta difference(const sync_jump&) const noexcept;
};

} // namespace knf::dsp
