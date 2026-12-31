#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/sources/sampled_cycle.hpp"
#include "knf/dsp/sources/slice.hpp"
#include "knf/dsp/sources/trajectory.hpp"
#include "knf/dsp/sources/voice.hpp"
#include "knf/patch/module.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <span>

namespace knf::dsp {

struct sync_delta;
struct sync_jump;

struct harmonic_state {
  harmonic_frames shape{};
  harmonic_frames::row base{}, delta{}, pace{};
  harmonic_frames::row levels{}, change{};
  const harmonic_state* ensemble{};
  bool fundamental{true};
  ramp fade{};
  double remaining{};
  double tilt{}, odd{}, morph{-1}, scale{};
  unsigned roll{}, last{};
  double power{}, slope{}, curve{};

  harmonic_state() = default;

  // the temporary reader borrows the full spectrum for normalization only.
  harmonic_state(const harmonic_state& all, unsigned index) noexcept
      : ensemble(&all), fundamental(index == 0), fade(all.fade) {
    levels[index] = all.levels[index];
    change[index] = all.change[index];
  }

  double gain(double mix) const noexcept {
    if (!curve) {
      return scale;
    }
    const double energy = power + mix * (slope + mix * curve);
    return .92 / std::sqrt(std::max(1., energy));
  }

  // two readers share the clock. each keeps just the harmonics on its side
  // of the split, so changing either gain never rebuilds the drawing.
  struct band {
    sampled_cycle<limits::harmonics> cycle, offset;
    unsigned highest{};

    void prepare(
        std::span<const double> amplitudes, std::span<const double> change, unsigned start
    ) noexcept;
  };

  band lower, upper;
  static constexpr unsigned unset = limits::harmonics + 1;
  unsigned partition{unset};

  static unsigned count(double step) noexcept {
    return step > 0 ? unsigned(std::min(double(limits::harmonics), .46 / step))
                    : limits::harmonics;
  }

  void prepare(unsigned split) noexcept;
  void update(
      const control_values&, const harmonic_frames&, const render_slice&, bool fresh
  ) noexcept;

  void update(const control_values& m, const harmonic_frames& data) noexcept {
    update(m, data, {}, true);
  }

  void limit(unsigned count) noexcept;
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

    template <bool moving>
    lanes add(
        const harmonic_state& wave, unsigned first, unsigned end, const lanes& mix
    ) noexcept {
      // Keep the recurrence local while reading the spectrum. Publish its
      // ending phase once, where the next band picks it up.
      lanes value{}, now = current, prior = previous;
      const lanes twice_cosine = coefficient;
      for (unsigned j = first; j < end; ++j) {
        for (unsigned i = 0; i < width; ++i) {
          double level = wave.levels[j];
          if constexpr (moving) {
            level += mix[i] * wave.change[j];
          }
          value[i] += now[i] * level;
          const double next = twice_cosine[i] * now[i] - prior[i];
          prior[i] = now[i];
          now[i] = next;
        }
      }
      current = now;
      previous = prior;
      return value;
    }
  };

  harmonic_state& wave;
  unsigned split;
  double low, top, spread, side_level;

public:
  harmonic_voice(harmonic_state& state, const control_values& m, double width) noexcept
      : wave(state), split(std::min(unsigned(m.split()) - 1, wave.last)), low(m.low() * .01),
        top(m.top() * .01), spread(width), side_level(state.fundamental ? low : 0) {}

  template <bool moving = false>
  void render(
      unsigned frames,
      const auto& tick,
      sample_block& audio,
      sample_block& detail,
      double offset = 0.
  ) const noexcept {
    if constexpr (!moving) {
      if (wave.fade.step) {
        return render<true>(frames, tick, audio, detail, offset);
      }
    }
    const auto detuned = [&](double p) { return side_level * signal::sine(p); };
    for (unsigned start = 0; start < frames; start += partial_sum::width) {
      partial_sum sum;
      partial_sum::lanes mix{};
      std::array<phase_sample, partial_sum::width> samples;
      const unsigned n = std::min(partial_sum::width, frames - start);
      for (unsigned i = 0; i < n; ++i) {
        if constexpr (moving) {
          mix[i] = wave.fade(start + i) + offset * wave.fade.step;
        }
        samples[i] = tick(start + i);
        sum.start(i, samples[i].main);
      }

      const auto lower = sum.add<moving>(wave, 0, split, mix);
      const auto upper = sum.add<moving>(wave, split, wave.last, mix);
      for (unsigned i = 0; i < n; ++i) {
        const double scale = moving ? wave.gain(mix[i]) : wave.scale;
        const double value = scale * (lower[i] * low + upper[i] * top);
        audio[start + i] = samples[i].mix(value, spread, detuned);
        detail[start + i] = float(upper[i] * scale * top * (1 - spread * .5) * samples[i].ring);
      }
    }
  }

  void project(
      const projected_cycle::voice&,
      double step,
      double side_rate,
      std::span<phase_sample>,
      source_output&
  ) const noexcept;
  sync_delta difference(const sync_jump&, double at) const noexcept;
};

} // namespace knf::dsp
