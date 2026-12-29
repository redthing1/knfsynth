#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/classic.hpp"
#include "knf/dsp/sources/formant.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/spectrum.hpp"
#include "knf/dsp/sources/table_voice.hpp"
#include "knf/dsp/sources/voice.hpp"

#include <utility>

namespace knf::dsp {
namespace {
using signal::fraction;
using signal::sine;

struct pulse_shape {
  double bend, scale, edge, detail, core;

  explicit pulse_shape(const control_values& m) noexcept
      : bend(.55 + m.bend() * .043), scale(1 - std::exp2(-bend)), edge(m.bite() * .013),
        detail(m.detail() * .01), core(m.core() * .01) {}

  double operator()(double phase, double density) const noexcept {
    const double half = fraction(phase * 2);
    const double polarity = phase < .5 ? 1 : -1;
    const double swept = (1 - std::exp2(-bend * half)) / scale;
    const double p = swept * density;

    const double burst = sine(half * .5) * (.46 + .54 * (1 - half));
    const double rough =
        sine(2 * p + .07) * .38 + sine(3 * p - .1) * .19 + polarity * sine(p + .22) * .4;
    return core * sine(phase) + edge * burst * (sine(p) * .88 + detail * rough);
  }
};

ramp density_ramp(
    const control_values& m, const render_slice& slice, double& current
) noexcept {
  const double age = std::max(0., slice.age_ms - slice.elapsed * 1000. / slice.rate);
  const double motion = m.motion() * slice.duration;
  const double drift = m.drift() * .004 * std::max(0., 1 - age / motion);
  const double target = std::clamp(m.density() * (1 + drift), 1., 24.);
  if (!current) {
    current = target;
  }
  return slice.ramp_to(current, target);
}

struct phase_sample {
  double main, side, ring;

  float mix(double value, double spread, const auto& detuned) const noexcept {
    if (spread > 0) {
      value += spread * .5 * (detuned(side) - value);
    }
    return float(value * ring);
  }
};

struct phase_clock {
  const source_input* input;
  std::array<double, quantum>& wrap;
  ramp offset;
  double step, side_rate;
  sync_jump* events{};

  void reset(
      unsigned i,
      double& main,
      double& side,
      double* sub,
      double rate,
      double other_rate,
      double turn
  ) const noexcept {
    // width adds a second clock. a reset pulls both towards their note
    // origins, even when the detuned voice is temporarily inaudible.
    const double depth = input->sync[i], remaining = input->remaining[i];
    const phase_reset primary(main, rate, depth, remaining);
    const phase_reset pair(side, other_rate, depth, remaining, .13);
    const auto bass = sub ? phase_reset(*sub, step * .5, depth, remaining) : phase_reset{};
    if (events) {
      // the phase control and scatter continue across each crossing.
      const double at = turn + (1 - remaining) * offset.step;
      events[i] = {primary, pair, bass, at, rate + offset.step, other_rate + offset.step};
    }
    wrap[i] = primary.wrap;
  }

  phase_sample tick(
      unsigned i, double& main, double& side, bool report, double* sub = nullptr
  ) const noexcept {
    const double start = offset(i);
    const double turn = input ? input->phase[i] + start : start;
    const double ring = input && !events ? input->ring[i] : 1.;
    const phase_sample sample{fraction(main + turn), side + turn, ring};

    // both tones follow the same linear deviation. the sub is independent.
    const double deviation = input ? input->frequency[i] : 0.;
    const double rate = step + deviation;
    const double other_rate = side_rate + deviation;

    if (input && input->sync[i] > 0) [[unlikely]] {
      reset(i, main, side, sub, rate, other_rate, turn);
    } else {
      side = fraction(side + other_rate);
      if (sub) {
        *sub = fraction(*sub + step * .5);
      }
      if (report) {
        wrap[i] = advance_phase(main, rate);
      } else {
        main = fraction(main + rate);
      }
    }
    return sample;
  }
};

// synthesize the two cycles at their own rates, then apply the original
// sub, width and ring mix in order. the sample clocks never move in bulk.
template <bool report>
void classic_run(
    const oscillator_voice<classic_wave>& voice,
    oscillator_state& state,
    const phase_clock& clock,
    std::span<float> out
) noexcept {
  std::array<double, quantum> main, side, bass;
  double first = state.phase, second = state.side, sub = state.sub;

  for (unsigned i = 0; i < out.size(); ++i) {
    const auto sample = clock.tick(i, first, second, report);
    main[i] = sample.main;
    if (voice.spread) {
      side[i] = fraction(sample.side);
    }
    if (voice.sub) {
      bass[i] = sine.wrapped(sub);
    }
    sub = fraction(sub + voice.step * .5);
  }
  state.phase = first;
  state.side = second;
  state.sub = sub;

  voice.wave.render(std::span(main).first(out.size()), voice.step);
  if (voice.spread) {
    voice.wave.render(std::span(side).first(out.size()), voice.side_rate);
  }

  for (unsigned i = 0; i < out.size(); ++i) {
    const double value =
        voice.mix(main[i], voice.sub ? bass[i] : 0, voice.spread ? side[i] : 0);
    out[i] = float(value * (clock.input ? clock.input->ring[i] : 1.));
  }
}

// consecutive samples have independent recurrences. advancing a few at a time
// keeps the sum in harmonic order and carries the same phase across the split.
struct partial_sum {
  static constexpr unsigned width = 8;
  using lanes = std::array<double, width>;
  lanes current{}, coefficient{}, previous{};

  void start(unsigned lane, double phase) noexcept {
    current[lane] = sine(phase);
    coefficient[lane] = 2 * sine(phase + .25);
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

struct harmonic_voice {
  std::span<const double> levels;
  unsigned split;
  double scale, low, top, spread;

  harmonic_voice(const harmonic_state& wave, const control_values& m, double width) noexcept
      : levels(wave.levels.data(), wave.roll),
        split(std::min(unsigned(m.split()) - 1, wave.roll)), scale(wave.scale),
        low(m.low() * .01), top(m.top() * .01), spread(width) {}

  void render(unsigned frames, const auto& tick, source_output& out) const noexcept {
    const auto detuned = [&](double p) { return low * sine(p); };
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
        out.audio[start + i] = samples[i].mix(value, spread, detuned);
        out.detail[start + i] =
            float(upper[i] * scale * top * (1 - spread * .5) * samples[i].ring);
      }
    }
  }

  sync_delta difference(const sync_jump& change) const noexcept {
    const auto& [main, pair, bass, offset, rate, side_rate] = change;
    const double amount = spread * .5;
    sync_delta delta{};
    for (unsigned i = 0; i < levels.size(); ++i) {
      const unsigned k = i + 1;
      const bool detail = i >= split;
      const double level = levels[i] * scale * (detail ? top : low) * (1 - amount);
      if (level) {
        sync_filter::add_tone(
            detail ? delta.detail : delta.full,
            k * (main.before + offset),
            k * (main.after + offset),
            k * rate,
            0,
            level
        );
      }
    }
    if (amount) {
      sync_filter::add_tone(
          delta.full, pair.before + offset, pair.after + offset, side_rate, 0, amount * low
      );
    }
    for (unsigned i = 0; i < delta.full.size(); ++i) {
      delta.full[i] += delta.detail[i];
    }
    return delta;
  }
};

} // namespace

void harmonic_state::update(
    const control_values& m, const harmonic_frames& data, unsigned count
) noexcept {
  // morphing costs one interpolation per partial. rebuild the endpoints
  // only when the drawing or the spectral balance changes.
  if (shape != data || tilt != m.tilt() || odd != m.odd()) {
    shape = data;
    tilt = m.tilt();
    odd = m.odd();
    morph = -1;

    for (unsigned i = 0; i < base.size(); ++i) {
      const double gain = emphasis(tilt, odd, i);
      base[i] = data[0][i] * gain;
      delta[i] = (data[1][i] * gain - base[i]) * .01;
    }
  }

  if (morph == m.morph() && roll == count) {
    return;
  }

  morph = m.morph();
  roll = count;
  double power = 0;
  for (unsigned i = 0; i < roll; ++i) {
    levels[i] = base[i] + morph * delta[i];
    power += levels[i] * levels[i];
  }
  scale = .92 / std::sqrt(std::max(1., power));
}

double tuned_hz(const control_values& m, double reference) noexcept {
  return reference * m.ratio() * std::exp2((m.pitch() + m.cents() * .01) / 12);
}

void oscillator_state::render(
    const oscillator_source& source,
    const render_slice& slice,
    source_output& out,
    member_shift shift,
    member_mode mode
) noexcept {
  const auto& [model, wave, classic, input, table, changes] = source;
  const bool clock_only = mode == member_mode::clock;
  const bool report = mode != member_mode::pair;
  const auto& [m, drawing] = model;
  const auto kind = m.kind();
  const auto [step, spread, side_rate] = oscillator_rates(m, tuned_hz(m, slice.hz), slice.rate);
  const double origin = m.phase() * .01 + shift.phase.start;

  std::array<sync_jump, quantum> events;
  const bool active = changes && !clock_only;
  const phase_clock clock{
      input,
      out.wrap,
      {origin, shift.phase.step},
      step,
      side_rate,
      active ? events.data() : nullptr
  };
  const auto tick = [&](unsigned i) { return clock.tick(i, phase, side, report); };
  const auto finish = [&](const auto& difference) {
    if (!active) {
      return;
    }
    for (unsigned n = 0; n < changes->count; ++n) {
      const auto i = changes->offsets[n];
      changes->add(n, difference(i, events[i]), shift.level, shift.pan);
    }
  };

  if (kind == module_kind::table) {
    const table_tuning tuning{step * slice.rate, spread ? side_rate : step, spread, clock_only};
    table_voice voice(model, slice, tuning, shift, position, table);
    for (unsigned i = 0; i < slice.frames; ++i) {
      const auto sample = tick(i);
      if (!clock_only) {
        const auto frame = voice.read(i, sample.main, sample.side);
        out.audio[i] = float(frame.full * sample.ring);
        if (shift.read == table_output::split) {
          out.detail[i] = float(frame.selected * sample.ring);
        }
      }
    }
    return finish([&](unsigned i, const sync_jump& change) {
      return voice.difference(i, change);
    });
  }

  const auto play = [&](const auto& voice) {
    const auto bandwidth = [&](unsigned i) {
      return active ? std::min(.5, std::abs(step + input->frequency[i])) : step;
    };
    for (unsigned i = 0; i < slice.frames; ++i) {
      const double bass = sub;
      const auto sample = clock.tick(i, phase, side, report, &sub);
      if (!clock_only) {
        const double value = voice.sample(sample.main, sample.side, bass, bandwidth(i), i);
        out.audio[i] = float(value * sample.ring);
      }
    }
    finish([&](unsigned i, const sync_jump& change) {
      return change.cycle(voice, bandwidth(i), i);
    });
  };

  if (kind == module_kind::formant) {
    const formant_wave cycle(formant, m, slice, step, side_rate);
    return play(oscillator_voice{cycle, step, side_rate, spread, 0.});
  }

  if (classic) {
    const oscillator_voice voice{*classic, step, side_rate, spread, m.sub()};
    if (active || clock_only) {
      return play(voice);
    }
    const auto audio = std::span(out.audio).first(slice.frames);
    if (report) {
      return classic_run<true>(voice, *this, clock, audio);
    }
    return classic_run<false>(voice, *this, clock, audio);
  }

  if (clock_only) {
    // the centre can rejoin on the next edit. preserve its clock and
    // pulse ramp, but skip all waveform and spectrum evaluation.
    if (kind == module_kind::pulse) {
      density_ramp(m, slice, density);
    }
    for (unsigned i = 0; i < slice.frames; ++i) {
      tick(i);
    }
    return;
  }

  if (wave) {
    const auto count = step > 0 ? unsigned(std::min(double(limits::harmonics), .46 / step))
                                : limits::harmonics;
    wave->update(m, drawing_as<harmonic_frames>(drawing), count);
    const harmonic_voice voice(*wave, m, spread);
    voice.render(slice.frames, tick, out);
    return finish([&](unsigned, const sync_jump& change) { return voice.difference(change); });
  }

  const pulse_shape pulse(m);
  const auto motion = density_ramp(m, slice, density);
  for (unsigned i = 0; i < slice.frames; ++i) {
    const auto sample = tick(i);
    out.audio[i] = sample.mix(pulse(sample.main, motion(i)), spread, sine);
  }
  finish([&](unsigned i, const sync_jump& change) {
    return change.difference([&](double p, double q) {
      const phase_sample sample{p, q, 1};
      return std::pair{sample.mix(pulse(p, motion(i)), spread, sine), 0.};
    });
  });
}
} // namespace knf::dsp
