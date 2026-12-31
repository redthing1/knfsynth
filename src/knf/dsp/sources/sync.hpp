#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/slice.hpp"

#include <array>
#include <span>

namespace knf::dsp {

// report the last natural crossing as a fraction of the sample interval.
// zero means no crossing. a backwards clock leaves zero without retriggering.
inline double advance_phase(double& phase, double cycles) noexcept {
  const double start = phase;
  const double next = start + cycles;
  phase = signal::fraction(next);
  if (next >= 1 && cycles > 0) {
    return 1 - phase / cycles;
  }
  if (next <= 0 && cycles < 0 && (start > 0 || next <= -1)) {
    return phase ? 1 + (1 - phase) / cycles : 1;
  }
  return 0;
}

struct sync_impulse;

struct phase_reset {
  double before, after, wrap;
  phase_reset() = default;
  phase_reset(
      double& phase, double step, const sync_impulse& impulse, double origin = 0
  ) noexcept;
};

class sync_filter {
public:
  static constexpr unsigned taps = 32;
  static constexpr unsigned radius = 7;
  static constexpr double spacing = .60;
  using block = std::array<float, taps>;
  using probes = std::array<double, 2 * radius + 1>;

  void begin(double rate, bool fresh) noexcept {
    if (fresh) {
      mix = taps;
    }
    const double g = signal::pi * 5. / rate;
    reject = 2 * g / (1 + g);
  }

  bool active() const noexcept {
    return mix != 0;
  }

  static void add_tone(
      probes& change, double before, double after, double step, double cosine, double sine
  ) noexcept;

  float push(float sample) noexcept;
  float push(float sample, float midpoint) noexcept;
  void insert(double remaining, const probes& change, bool doubled) noexcept;
  void release(std::span<float>) noexcept;

private:
  block line{};
  unsigned mix{};
  double bias{}, reject{};

  float process(float sample) noexcept;
  float output(float result, float raw) noexcept;
};

struct source_input;
struct source_output;

struct sync_delta {
  sync_filter::probes full, detail;
};

template <typename Wave> struct oscillator_voice;

struct sync_jump {
  phase_reset main, side, bass;
  double offset, rate, side_rate;

  template <typename Wave>
  sync_delta cycle(
      const oscillator_voice<Wave>&,
      double bandwidth,
      unsigned i,
      double time,
      double rate_scale
  ) const noexcept;

  static constexpr unsigned probe_reads = 2 * sync_filter::probes{}.size();

  sync_delta difference(const auto& read) const noexcept {
    sync_delta delta;
    for (unsigned i = 0; i < delta.full.size(); ++i) {
      const double time = (double(i) - sync_filter::radius) * sync_filter::spacing;
      const double p = offset + rate * time;
      const double q = offset + side_rate * time;
      const auto [from, selected_before] =
          read(signal::fraction(main.before + p), side.before + q);
      const auto [to, selected_after] = read(signal::fraction(main.after + p), side.after + q);
      delta.full[i] = to - from;
      delta.detail[i] = selected_after - selected_before;
    }
    return delta;
  }
};

// every member resets at the same instant. the discontinuity is linear,
// so mix the changes before applying the reconstruction once per outlet.
struct sync_events {
  struct channel {
    std::array<sync_filter::probes, quantum> changes;
    sample_block middle;
  };

  channel audio, side, detail, detail_side;
  std::array<unsigned, quantum> offsets;
  unsigned count{};
  const source_input* input{};

  sync_events(const source_input*, unsigned frames) noexcept;
  void add(unsigned index, const sync_delta&, ramp level, ramp pan) noexcept;
  void mix_midpoints(
      std::span<const float> full, std::span<const float> band, ramp level, ramp pan
  ) noexcept;
};

struct sync_outputs {
  sync_filter audio{}, side{}, detail{}, detail_side{};

  void render(
      sync_events&, const render_slice&, source_output&, bool split, bool fresh
  ) noexcept;
};

} // namespace knf::dsp
