#pragma once

#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/math/fft.hpp"

#include <array>
#include <bit>
#include <numbers>

namespace knf::dsp {

class pulse_wave {
public:
  static constexpr unsigned width = 8;

private:
  static_assert(quantum % width == 0);
  using lanes = std::array<double, width>;

  static constexpr unsigned capacity = pulse_spectrum::capacity;
  static_assert(capacity <= fft::max_size);
  static constexpr double onset = .35;
  static constexpr double shoulder = .465;
  static constexpr double stop = .498;

  pulse_spectrum& spectrum;
  pulse_spectrum::motion motion;
  ramp position;
  std::array<double, quantum> modulation{};
  double core, bite, scale, slope, peak, correction;

  struct halves {
    double same, opposite;
  };

  // only the last component changes sign in the second half.
  halves burst(double phase, double rate = 0) const noexcept {
    const auto pass = [](double rate) {
      return signal::smoothstep(signal::unit((.5 - rate) / .11));
    };
    const double depth = motion.detail;
    const auto& sine = signal::sine;
    const double main = .88 * sine(phase);
    if (!depth) {
      return {pass(rate) * main, 0};
    }
    const double texture = .38 * pass(2 * rate) * sine(2 * phase + .07) +
                           .19 * pass(3 * rate) * sine(3 * phase - .1);
    return {pass(rate) * main + depth * texture, .4 * depth * pass(rate) * sine(phase + .22)};
  }

  static double window(double u) noexcept {
    return signal::sine.wrapped(.5 * u) * (1 - .54 * u);
  }

  // both endpoint signals are real. pack them as the real and imaginary
  // parts of one cycle, then separate them using conjugate symmetry.
  void prepare() const noexcept {
    if (spectrum.last == motion) {
      return;
    }
    spectrum.last = motion;
    const bool moving = motion.start != motion.end;

    // peak / onset bounds the period in samples once projection starts.
    // the upper fade-in limit below also keeps that period under capacity.
    const unsigned size = std::min(capacity, std::bit_ceil(unsigned(peak / onset) + 1));
    const unsigned half = size / 2;
    const double ratio = std::exp2(-motion.bend / half);
    std::array<fft::bin, capacity> work;
    double decay = 1;
    for (unsigned i = 0; i < half; ++i) {
      const double u = double(i) / half;
      const double level = window(u) / size;
      const double travel = (1 - decay) * scale;
      const auto a = burst(motion.start * travel);
      const auto b = moving ? burst(motion.end * travel) : halves{};
      work[i] = {float(level * (a.same + a.opposite)), float(level * (b.same + b.opposite))};
      work[half + i] = {
          float(level * (a.same - a.opposite)), float(level * (b.same - b.opposite))
      };
      decay *= ratio;
    }

    fft::forward({work.data(), size});
    auto& parts = spectrum.harmonics;
    const auto [first, last] = work[0];
    parts[0] = {first, 0, moving ? last - first : 0, 0};
    for (unsigned i = 1; i < half; ++i) {
      const auto [a, b] = work[i];
      const auto [c, d] = work[size - i];
      const float x = a + c, y = d - b;
      parts[i] = {x, y, moving ? b + d - x : 0, moving ? a - c - y : 0};
    }
  }

  static double taper(unsigned k, double rate) noexcept {
    return signal::smoothstep(signal::unit((stop - k * rate) / (stop - shoulder)));
  }

  struct band {
    double rate, mix;
    unsigned count, full;
  };

  band limit(double rate) const noexcept {
    // the first part of the sweep moves fastest. use the direct cycle
    // below the crossover, including the bottom of the very densest scans.
    const double risk = signal::smoothstep(signal::unit((peak * rate - onset) / (.43 - onset)));
    const double room = signal::smoothstep(signal::unit((capacity * rate - 1) / .2));
    if (!risk || !room || !bite) {
      return {rate, 0, 0, 0};
    }
    return {rate, risk * room, std::max(1u, unsigned(stop / rate)), unsigned(shoulder / rate)};
  }

  double direct(double phase, double t, band pitch) const noexcept {
    const double u = signal::fraction(phase * 2);
    const double decay = std::exp2(-motion.bend * u);
    const double travel = (1 - decay) * scale;
    const double density = motion.start + t * (motion.end - motion.start);
    const auto value = [&](double depth, double rate) {
      const auto [same, opposite] = burst(depth * travel, rate);
      return phase < .5 ? same + opposite : same - opposite;
    };

    // interpolating two spectra alone would crossfade separate bursts
    // during a fast attack. restore the actual in-band path between them.
    double sample = pitch.mix < 1 ? (1 - pitch.mix) * value(density, 0) : 0;
    const double rate = pitch.rate * slope * decay * density;
    if (pitch.mix && correction && rate < .5) {
      const double a = value(motion.start, rate);
      const double b = value(motion.end, rate);
      sample += pitch.mix * correction * (value(density, rate) - (a + t * (b - a)));
    }
    return window(u) * sample;
  }

  // Clenshaw's recurrence reads a cosine and sine series at each phase.
  // separate lanes advance together without rounding or moving a clock.
  template <bool moving>
  lanes sum(
      const lanes& phase,
      const lanes& time,
      const std::array<band, width>& bands,
      unsigned count,
      unsigned full
  ) const noexcept {
    lanes sine, cosine;
    for (unsigned i = 0; i < width; ++i) {
      const auto [s, c] = signal::sine.quadrature(phase[i]);
      const double gain = 1.5 - .5 * (c * c + s * s);
      sine[i] = s * gain;
      cosine[i] = c * gain;
    }

    const auto& parts = spectrum.harmonics;
    lanes x{}, y{}, u{}, v{};
    for (unsigned k = count; k; --k) {
      const auto& h = parts[k];
      for (unsigned i = 0; i < width; ++i) {
        const double a = moving ? h.cosine + h.delta_cosine * time[i] : h.cosine;
        const double b = moving ? h.sine + h.delta_sine * time[i] : h.sine;
        const double gain = k <= full ? 1. : taper(k, bands[i].rate);
        const double p = x[i], q = y[i];
        x[i] = a * gain + 2 * cosine[i] * p - u[i];
        y[i] = b * gain + 2 * cosine[i] * q - v[i];
        u[i] = p;
        v[i] = q;
      }
    }

    lanes result;
    for (unsigned i = 0; i < width; ++i) {
      const double dc = parts[0].cosine + (moving ? parts[0].delta_cosine * time[i] : 0.);
      result[i] = dc + x[i] * cosine[i] - u[i] + y[i] * sine[i];
    }
    return result;
  }

public:
  pulse_wave(
      const control_values& m,
      const render_slice& slice,
      pulse_state& state,
      pulse_spectrum& memory,
      const source_input* input
  ) noexcept
      : spectrum(memory), motion{.55 + .043 * m.bend(), .01 * m.detail(), 0, 0},
        core(m.core() * .01), bite(m.bite() * .013) {
    // bandwidth follows phase modulation as well as signed FM. keep
    // the previous offset across host blocks, independent of the clock.
    if (input) {
      double previous = state.current ? state.phase : input->phase[0];
      for (unsigned i = 0; i < slice.frames; ++i) {
        const double phase = input->phase[i];
        modulation[i] = input->frequency[i] + (phase - previous);
        previous = phase;
      }
      state.phase = previous;
    } else {
      state.phase = 0;
    }

    const double age = std::max(0., slice.age_ms - slice.elapsed * 1000. / slice.rate);
    const double fall =
        m.drift() * .004 * std::max(0., 1 - age / (m.motion() * slice.duration));
    const double target = std::clamp(m.density() * (1 + fall), 1., 24.);

    // a host block may split one ramp. retain its original endpoints,
    // unless a live edit retargets the remaining samples.
    if (slice.elapsed <= state.first || !state.current || std::abs(state.to - target) > 1e-12) {
      state.from = state.current ? state.current : target;
      state.to = target;
      state.first = slice.elapsed;
    }
    motion.start = state.from;
    motion.end = state.to;
    const double elapsed = slice.elapsed - state.first;
    const double size = elapsed + slice.frames + slice.remaining;
    position = {elapsed / size, 1 / size};
    state.current = slice.remaining
                        ? motion.start + position(slice.frames) * (motion.end - motion.start)
                        : motion.end;

    scale = 1 / (1 - std::exp2(-motion.bend));
    slope = 2 * std::numbers::ln2 * motion.bend * scale;

    // reserve bandwidth for the leading edge even when detail is off.
    const double carrier = std::max(motion.start, motion.end) * slope;
    peak = std::max({52., carrier + 30, motion.detail ? 3 * carrier : 0.});
    correction =
        signal::smoothstep(signal::unit((std::abs(motion.end - motion.start) - .01) * 25));
  }

  lanes read(const lanes& phase, unsigned start, double step) const noexcept {
    std::array<band, width> bands;
    lanes time;
    unsigned count = 0, full = capacity / 2;
    band b{};
    for (unsigned i = 0; i < width; ++i) {
      const double speed = std::abs(step + modulation[start + i]);
      if (speed != b.rate) {
        b = limit(speed);
      }
      bands[i] = b;
      count = std::max(count, b.count);
      full = std::min(full, b.full);
      time[i] = position(start + i);
    }

    lanes audio{};
    if (count) {
      prepare();
      audio = motion.start == motion.end ? sum<false>(phase, time, bands, count, full)
                                         : sum<true>(phase, time, bands, count, full);
    }
    for (unsigned i = 0; i < width; ++i) {
      const auto b = bands[i];
      const double sample =
          bite && (b.mix < 1 || correction) ? direct(phase[i], time[i], b) : 0;
      audio[i] = core * signal::sine(phase[i]) + bite * (sample + b.mix * audio[i]);
    }
    return audio;
  }

  // the reset is linear. reuse each harmonic directly for the probes,
  // including the separate sine clock at nonzero width.
  sync_delta difference(
      const sync_jump& jump, unsigned i, double step, double spread
  ) const noexcept {
    const auto& [main, side, bass, offset, rate, side_rate] = jump;
    const auto pitch = limit(std::abs(step + modulation[i]));
    const double t = position(i);
    const double pair = .5 * spread;
    const double level = bite * (1 - pair);
    sync_delta delta{};
    if (level && (pitch.mix < 1 || correction)) {
      delta = jump.difference([&](double phase, double) {
        return std::pair{level * direct(phase, t, pitch), 0.};
      });
    }

    const auto add = [&](unsigned k, double x, double y) {
      sync_filter::add_tone(
          delta.full, k * (main.before + offset), k * (main.after + offset), k * rate, x, y
      );
    };
    if (core) {
      add(1, 0, core * (1 - pair));
    }
    if (pair) {
      sync_filter::add_tone(
          delta.full, side.before + offset, side.after + offset, side_rate, 0, pair
      );
    }
    if (pitch.count) {
      prepare();
      for (unsigned k = 1; k <= pitch.count; ++k) {
        const auto& h = spectrum.harmonics[k];
        const double gain = level * pitch.mix * taper(k, pitch.rate);
        add(k, gain * (h.cosine + t * h.delta_cosine), gain * (h.sine + t * h.delta_sine));
      }
    }
    return delta;
  }
};

} // namespace knf::dsp
