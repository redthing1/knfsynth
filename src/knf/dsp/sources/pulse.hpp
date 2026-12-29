#pragma once

#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/oscillator.hpp"
#include "knf/dsp/sources/voice.hpp"

#include <array>

namespace knf::dsp {

class pulse_wave {
public:
  static constexpr unsigned width = 8;

private:
  static_assert(quantum % width == 0);
  using lanes = std::array<double, width>;

  static constexpr unsigned capacity = pulse_spectrum::capacity;
  static constexpr double onset = .35;
  using band = pulse_spectrum::band;

  pulse_spectrum& spectrum;
  pulse_spectrum::motion motion;
  ramp position;
  std::span<const phase_motion> modulation;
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

  void prepare() const noexcept;

  double bandwidth(double step, unsigned i) const noexcept {
    return std::abs(step + (i < modulation.size() ? modulation[i].shift : 0.));
  }

  band limit(double rate) const noexcept {
    // the first part of the sweep moves fastest. use the direct cycle
    // below the crossover, including the bottom of the very densest scans.
    const double risk = signal::smoothstep(signal::unit((peak * rate - onset) / (.43 - onset)));
    const double room = signal::smoothstep(signal::unit((capacity * rate - 1) / .2));
    if (!risk || !room || !bite) {
      return {rate, 0, 0, 0};
    }
    return {
        rate,
        risk * room,
        std::max(1u, unsigned(pulse_spectrum::stop / rate)),
        unsigned(pulse_spectrum::shoulder / rate)
    };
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

  double highest(band pitch) const noexcept {
    if (!bite) {
      return 1;
    }
    // the correction follows the same local low-pass as the spectrum.
    return pitch.mix == 1 ? pitch.count : std::max(peak, double(pitch.count));
  }

  void project(
      const projected_cycle::voice& send,
      unsigned i,
      phase_sample& sample,
      oscillator_rates rates,
      band pitch
  ) const noexcept {
    const double t = send.cycle->control(position, i);
    const auto wave = [&](double phase) {
      const double clock = core * signal::sine.wrapped(phase);
      if (!bite) {
        return clock;
      }
      const double residual = pitch.mix < 1 || correction ? direct(phase, t, pitch) : 0.;
      const double series = pitch.mix ? pitch.mix * spectrum.read(phase, t) : 0.;
      return clock + bite * (residual + series);
    };

    const double blend = .5 * rates.spread;
    const double unfiltered =
        send.smooth(i, sample.main, rates.step, 1 - blend, highest(pitch), wave);
    if (blend) {
      send.smooth(i, signal::fraction(sample.side), rates.side_rate, blend, 1., [](double p) {
        return signal::sine.wrapped(p);
      });
    }
    sample.ring *= unfiltered;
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
        const double gain = k <= full ? 1. : bands[i].taper(k);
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
      std::span<const phase_motion> shifts
  ) noexcept;

  lanes read(const lanes& phase, unsigned start, double step) const noexcept {
    std::array<band, width> bands;
    lanes time;
    unsigned count = 0, full = capacity / 2;
    band b{};
    for (unsigned i = 0; i < width; ++i) {
      const double speed = bandwidth(step, start + i);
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

  projection_band range(oscillator_rates rates) const noexcept {
    return {rates.side_rate, highest(limit(rates.step))};
  }

  void render(
      std::span<float> audio,
      const auto& tick,
      oscillator_rates rates,
      double offset,
      const projected_cycle::voice& send
  ) const noexcept {
    rates.step += offset;
    rates.side_rate += offset;
    band pitch{};
    if (send.cycle) {
      pitch = limit(std::abs(rates.step));
      if (pitch.count) {
        prepare();
        spectrum.reconstruct(pitch);
      }
    }

    const auto frames = unsigned(audio.size());
    for (unsigned start = 0; start < frames; start += width) {
      const unsigned n = std::min(width, frames - start);
      std::array<phase_sample, width> samples;
      lanes phases{};
      bool direct = !send.cycle;
      for (unsigned i = 0; i < n; ++i) {
        auto& sample = samples[i];
        sample = tick(start + i);
        phases[i] = sample.main;
        if (send.cycle) {
          project(send, start + i, sample, rates, pitch);
          direct |= sample.ring != 0;
        }
      }

      if (!direct) {
        std::fill_n(audio.begin() + start, n, 0.f);
        continue;
      }
      const auto values = read(phases, start, rates.step);
      for (unsigned i = 0; i < n; ++i) {
        audio[start + i] = samples[i].mix(values[i], rates.spread, signal::sine);
      }
    }
  }

  // the reset is linear. reuse each harmonic directly for the probes,
  // including the separate sine clock at nonzero width.
  sync_delta difference(
      const sync_jump& jump, unsigned i, double step, double spread
  ) const noexcept;
};

} // namespace knf::dsp
