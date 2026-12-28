#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/classic.hpp"
#include "knf/dsp/sources/formant.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/spectrum.hpp"
#include "knf/dsp/sources/table.hpp"
#include "knf/dsp/sources/voice.hpp"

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

  phase_sample tick(unsigned i, double& main, double& side, bool report) const noexcept {
    const double start = offset(i);
    const double turn = input ? input->phase[i] + start : start;
    const phase_sample sample{fraction(main + turn), side + turn, input ? input->ring[i] : 1.};
    side = fraction(side + side_rate);

    // only the centre supplies a clock to the rest of the patch. resets
    // still affect all members, including those with no clock output.
    if (report || (input && input->sync[i] > 0)) {
      wrap[i] = input ? input->advance(main, step, i) : advance_phase(main, step);
    } else {
      const double rate = input ? step + input->frequency[i] : step;
      main = fraction(main + rate);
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

void harmonics(
    const harmonic_state& wave,
    const control_values& m,
    unsigned frames,
    double spread,
    const auto& tick,
    source_output& out
) noexcept {
  const auto count = wave.roll;
  const std::span<const double> levels(wave.levels.data(), count);
  const auto split = std::min(unsigned(m.split()) - 1, count);
  const double top = m.top() * .01;
  const double low = m.low() * .01;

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
      const double value = wave.scale * (lower[i] * low + upper[i] * top);
      out.audio[start + i] = samples[i].mix(value, spread, detuned);
      out.detail[start + i] =
          float(upper[i] * wave.scale * top * (1 - spread * .5) * samples[i].ring);
    }
  }
}
} // namespace

void harmonic_state::update(
    const control_values& m, const harmonic_frames& data, unsigned count
) noexcept {
  // morphing costs one interpolation per partial. Rebuild the endpoints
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
  const double ratio = has_ratio(m.kind()) ? m.ratio() : 1;
  return reference * ratio * std::exp2((m.pitch() + m.cents() * .01) / 12);
}

void oscillator_state::render(
    const oscillator_source& source,
    const render_slice& slice,
    source_output& out,
    member_shift shift,
    member_mode mode
) noexcept {
  const auto& [model, wave, classic, input, table] = source;
  const bool clock_only = mode == member_mode::clock;
  const bool report = mode != member_mode::pair;
  const auto& [m, drawing] = model;
  const auto kind = m.kind();
  const auto [step, spread, side_rate] = oscillator_rates(m, tuned_hz(m, slice.hz), slice.rate);
  const double origin = m.phase() * .01 + shift.phase.start;

  const phase_clock clock{input, out.wrap, {origin, shift.phase.step}, step, side_rate};
  const auto tick = [&](unsigned i) { return clock.tick(i, phase, side, report); };

  if (kind == module_kind::table) {
    const double band_rate = spread ? side_rate : step;
    double group_bend = warp;
    const auto* group = table.group;
    auto* workspace = group ? group->workspace : nullptr;
    table_scan::scratch storage;
    table_scan scan(
        model,
        slice,
        band_rate,
        shift,
        position,
        warp,
        clock_only ? nullptr : &storage,
        workspace
    );
    position.pass.hz = float(step * slice.rate);

    table_scan::scratch extra, start, group_start;
    std::optional<table_scan> moved, first, second;
    table_scan::companions heads;
    if (group) {
      auto& cursor = group->positions[shift.slot];
      const member_shift offset{
          shift.phase, shift.lane, group->step.travel, table_output::group, shift.slot
      };
      heads.group = &moved.emplace(
          module_view{group->controls, drawing},
          slice,
          band_rate,
          offset,
          cursor,
          group_bend,
          clock_only ? nullptr : &extra,
          workspace
      );
      cursor.pass.hz = position.pass.hz;
    }

    // the loop returns to the exact start. only the position survives a
    // closing fade, even if the other path is still moving independently.
    const auto rewind = [&](std::optional<table_scan>& head,
                            table_scan::scratch& buffer,
                            const control_values& controls,
                            table_output read,
                            table_position& cursor,
                            bool closing) {
      table_position initial{};
      double bend{};
      auto& prepared = head.emplace(
          module_view{controls, drawing},
          slice,
          band_rate,
          member_shift{shift.phase, shift.lane, 0, read, shift.slot},
          initial,
          bend,
          clock_only ? nullptr : &buffer
      );
      if (closing) {
        initial.pass.hz = position.pass.hz;
        cursor = initial;
      }
      return &prepared;
    };
    if (table.home) {
      heads.home = rewind(first, start, m, shift.read, position, table.step.closing);
    }
    if (table.group_home) {
      heads.group_home = rewind(
          second,
          group_start,
          group->controls,
          table_output::group,
          group->positions[shift.slot],
          group->step.closing
      );
    }

    for (unsigned i = 0; i < slice.frames; ++i) {
      const auto sample = tick(i);
      if (clock_only) {
        continue;
      }
      const auto frame = scan.together(heads, i, sample.main, sample.side, spread);
      const auto write = [&](source_output& target, const table_scan::outputs& values) {
        target.audio[i] = float(values.full * sample.ring);
        if (shift.read == table_output::split) {
          target.detail[i] = float(values.selected * sample.ring);
        }
      };
      write(out, frame.main);
      if (group) {
        group->out.audio[i] = float(frame.moved * sample.ring);
      }
      if (table.home) {
        write(*table.home, frame.home);
      }
      if (table.group_home) {
        table.group_home->audio[i] = float(frame.group_home * sample.ring);
      }
    }
    return;
  }

  const auto play = [&](const auto& voice, bool fresh, const auto& free_run) {
    if (input && input->synced) {
      sync.begin(slice.rate, fresh);
      return render_synced(voice, {slice, *input, out, clock.offset, clock_only});
    }

    if (clock_only) {
      for (unsigned i = 0; i < slice.frames; ++i) {
        tick(i);
        sub = fraction(sub + step * .5);
      }
    } else {
      free_run();
    }

    if (sync.active()) {
      if (clock_only) {
        sync = {};
      } else {
        sync.release({out.audio.data(), slice.frames});
      }
    }
  };

  if (kind == module_kind::formant) {
    const bool fresh = !formant.centre;
    const formant_wave cycle(formant, m, slice, step, side_rate);
    const oscillator_voice voice{cycle, step, side_rate, spread, 0.};
    return play(voice, fresh, [&] {
      for (unsigned i = 0; i < slice.frames; ++i) {
        const auto sample = tick(i);
        const double value = voice.sample(sample.main, sample.side, sub, step, i);
        out.audio[i] = float(value * sample.ring);
        sub = fraction(sub + step * .5);
      }
    });
  }

  if (classic) {
    const oscillator_voice voice{*classic, step, side_rate, spread, m.sub()};
    return play(voice, classic->fresh, [&] {
      const auto audio = std::span(out.audio).first(slice.frames);
      if (report) {
        classic_run<true>(voice, *this, clock, audio);
      } else {
        classic_run<false>(voice, *this, clock, audio);
      }
    });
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
    return harmonics(*wave, m, slice.frames, spread, tick, out);
  }

  const pulse_shape pulse(m);
  const auto motion = density_ramp(m, slice, density);
  for (unsigned i = 0; i < slice.frames; ++i) {
    const auto sample = tick(i);
    out.audio[i] = sample.mix(pulse(sample.main, motion(i)), spread, sine);
  }
}
} // namespace knf::dsp
