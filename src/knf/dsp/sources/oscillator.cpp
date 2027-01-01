#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/classic.hpp"
#include "knf/dsp/sources/formant.hpp"
#include "knf/dsp/sources/phase_clock.hpp"
#include "knf/dsp/sources/pulse.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/table_voice.hpp"
#include "knf/dsp/sources/voice.hpp"

#include <utility>

namespace knf::dsp {
namespace {
using signal::fraction;

// Advance all three clocks first. The shape pass needs the same speeds
// to correct a saw or pulse edge during a bend or a snapped glide.
template <bool report>
void classic_run(
    const oscillator_voice<classic_wave>& voice,
    oscillator_state& state,
    const auto& clock_at,
    bool moving,
    std::span<float> out,
    const member_shift& shift
) noexcept {
  std::array<double, quantum> main, side, bass, main_drift, side_drift;
  double first = state.phase, second = state.side, sub = state.sub;
  const auto* input = clock_at(0).input;

  for (unsigned i = 0; i < out.size(); ++i) {
    const auto clock = clock_at(i);
    const auto sample = clock.tick(i, first, second, report);
    main[i] = sample.main;
    if (voice.spread) {
      side[i] = fraction(sample.side);
      if (moving) {
        side_drift[i] = (clock.side_rate + clock.offset.step) - voice.side_rate;
      }
    }
    if (moving) {
      main_drift[i] = (clock.step + clock.offset.step) - voice.step;
    }
    if (voice.sub.active()) {
      bass[i] = voice.sub.sample(sub, clock.sub_rate, i);
    }
    sub = fraction(sub + clock.sub_rate);
  }
  state.phase = first;
  state.side = second;
  state.sub = sub;

  const auto count = moving ? out.size() : 0;
  voice.wave.render(
      std::span(main).first(out.size()),
      voice.step,
      shift,
      voice.main_gain(),
      std::span(main_drift).first(count)
  );
  if (voice.spread) {
    voice.wave.render(
        std::span(side).first(out.size()),
        voice.side_rate,
        shift,
        {voice.spread * .5},
        std::span(side_drift).first(count)
    );
  }

  for (unsigned i = 0; i < out.size(); ++i) {
    const double value =
        voice.mix(main[i], voice.sub.active() ? bass[i] : 0, voice.spread ? side[i] : 0, i);
    out[i] = float(value * (input ? input->ring[i] : 1.));
  }
}

} // namespace

oscillator_tuning::oscillator_tuning(const control_values& m, double reference) noexcept
    : base(reference * m.ratio() * std::exp2((m.pitch() + m.cents() * .01) / 12)),
      offset(m.offset_hz()) {}

void oscillator_state::render(
    const oscillator_source& source,
    const render_slice& slice,
    source_output& out,
    member_shift shift,
    member_mode mode
) noexcept {
  const auto& m = source.model.values;
  const auto kind = m.kind();
  const bool clock_only = mode == member_mode::clock;
  const bool report = mode != member_mode::pair;
  const auto* classic = source.classic;
  const auto* input = source.input;
  auto* projector = source.projector;
  auto* changes = source.events;

  const oscillator_tuning tuning(m, slice.hz);
  const oscillator_rates rates(m, tuning.hz(), slice.rate);
  const auto& [step, spread, side_rate] = rates;
  const double sub_rate = classic ? step / m.sub_turns() : 0.;
  // set the three clocks once. live phase and scatter rotate the read
  // independently, so editing a start cannot turn an already held note.
  if (source.reset_clocks) {
    const auto& start = clock_starts[shift.slot];
    phase = fraction(m[start.main] * .01);
    side = fraction(m[start.side] * .01);
    if (classic) {
      sub = fraction(m[start.sub] * .01);
    }
  } else if (classic && !last_step) {
    sub = phase / m.sub_turns();
  }

  // coast at the last natural pitch, without inventing modulation or sync
  // during silence. a new clock runs from frame zero at its first pitch.
  if (const auto* rest = source.rest) {
    const auto pitch = last_step ? last_step : step;
    const auto idle_frames = rest->equivalent_frames(shift.slot, pitch, slice.rate);
    const double cycles = idle_frames * pitch;
    phase = fraction(phase + cycles);
    side = fraction(side + idle_frames * (last_side_rate ? last_side_rate : side_rate));
    sub = fraction(sub + idle_frames * (last_sub_rate ? last_sub_rate : sub_rate));
  }
  shift.phase.start += source.rotation.start;
  shift.phase.step += source.rotation.step;

  std::array<sync_jump, quantum> events;
  const bool active = changes && !clock_only;
  const bool doubled = active && input->window_count;
  sync_midpoints middle;
  const phase_clock clock{
      input,
      out.wrap,
      shift.phase,
      step,
      side_rate,
      active ? events.data() : nullptr,
      out.clock,
      doubled ? &middle : nullptr,
      sub_rate
  };
  const auto clock_at = [&](unsigned i) {
    auto at = clock;
    if (!slice.glide.empty()) {
      const oscillator_rates speed(m, tuning.hz(slice.glide[i]), slice.rate);
      at.step = speed.step;
      at.side_rate = speed.side_rate;
      at.sub_rate = classic ? speed.step / m.sub_turns() : 0.;
    }
    return at;
  };
  // A free clock carries the last pitch it played through the rest.
  const auto last = clock_at(slice.frames - 1);
  last_step = last.step;
  last_side_rate = last.side_rate;
  last_sub_rate = last.sub_rate;

  if (auto* launch = source.launch) {
    const auto tick = [](double turn) { return std::uint16_t(unsigned(turn * 65536 + .5)); };
    const double start = fraction(phase + clock.phase_offset(0));
    launch[shift.slot] = {
        tick(phase), tick(side), tick(sub), std::uint8_t(unsigned(start * 256 + .5))
    };
  }

  const auto midpoint_phase = [&](unsigned i) { return middle.phase[i]; };
  const auto finish = [&](const auto& difference, bool split = false) {
    if (!active) {
      return;
    }
    if (doubled) {
      changes->mix_midpoints(
          std::span(middle.audio).first(slice.frames),
          std::span(middle.detail).first(split ? slice.frames : 0),
          shift.level,
          shift.pan
      );
    }
    for (unsigned n = 0; n < changes->count; ++n) {
      const auto i = changes->offsets[n];
      changes->add(n, difference(i, events[i]), shift.level, shift.pan);
    }
  };

  if (kind == module_kind::table) {
    const table_tuning tuning{rates, clock_only, source.trace};
    table_voice voice(source.model, slice, tuning, shift, position, source.table);
    const bool split = shift.read == table_output::split;
    std::array<phase_sample, quantum> samples;

    const auto scan = [&]<bool modulated>() {
      // keep both clocks local through the scan, including resets.
      double first = phase, second = side;
      const auto write = [&](unsigned i, table_scan::outputs frame, double weight = 1.) {
        out.audio[i] = float(frame.full * weight);
        if (split) {
          out.detail[i] = float(frame.selected * weight);
        }
      };

      // only midpoint sync and projected cycles need extra reads between ticks.
      const bool batch = !modulated || (!doubled && !projector);
      if (batch && !clock_only && voice.can_stream()) {
        auto path = voice.plan();
        path.prepare(source.table.workspace, slice.frames);
        const auto stream = [&]<std::size_t n>() {
          // finish both clocks before the row reads. this keeps the warp
          // arithmetic out of the interpolation loop.
          std::array<table_warp::projection, quantum> projected;
          for (unsigned i = 0; i < slice.frames; ++i) {
            phase_sample sample{};
#if defined(NDEBUG) && __has_cpp_attribute(clang::always_inline)
            [[clang::always_inline]]
#endif
            sample = clock_at(i).tick<modulated>(i, first, second, report);
            projected[i] = path.project<n>(i, sample.main, sample.side);
          }

          const auto mix = [&](unsigned i, table_scan::outputs value) {
            write(i, value, modulated ? clock.weight(i) : 1.);
          };
          path.render<n>(std::span(projected).first(slice.frames), n == 2 ? spread : 0., mix);
        };

        if (spread > 0) {
          stream.template operator()<2>();
        } else {
          stream.template operator()<1>();
        }
      } else {
#if defined(NDEBUG) && __has_cpp_attribute(clang::always_inline)
        [[clang::always_inline]]
#endif
        for (unsigned i = 0; i < slice.frames; ++i) {
          const auto sample = clock_at(i).tick<modulated>(i, first, second, report);
          if (clock_only) {
            continue;
          }
          double weight = sample.ring;
          if (modulated && projector) {
            samples[i] = sample;
            weight *= projector->direct(i);
          }
          const auto frame =
              weight ? voice.read(i, sample.main, sample.side) : table_scan::outputs{};
          write(i, frame, weight);
          if (modulated && doubled) {
            const auto mid = middle.phase[i];
            const auto both = voice.read(i, mid.main, mid.side);
            middle.audio[i] = float(both.full);
            if (split) {
              middle.detail[i] = float(both.selected);
            }
          }
        }
      }
      phase = first;
      side = second;
    };

    // choose once per slice. a steady stack needs no input, sync or
    // projection checks per sample.
    if (input || projector || clock.offset.step) {
      scan.template operator()<true>();
    } else {
      scan.template operator()<false>();
    }

    if (projector && !clock_only) {
      const projected_cycle::voice send{projector, shift.level, shift.pan};
      const auto played = std::span(samples).first(slice.frames);
      if (split) {
        voice.project<true>(send, played, rates, shift.phase.step);
      } else {
        voice.project<false>(send, played, rates, shift.phase.step);
      }
      return;
    }
    return finish(
        [&](unsigned i, const sync_jump& change) { return voice.difference(i, change); }, split
    );
  }

  const auto play = [&](auto voice) {
    // the formant packet follows pitch directly. other shapes track
    // each clock's phase motion, including through a reset.
    const auto other = voice.side_rate;
    const auto tune = [&](unsigned i) {
      const auto at = clock_at(i);
      voice.side_rate = other + (at.side_rate - side_rate);
      voice.sub_rate = at.sub_rate;
      return at;
    };
    const auto bandwidth = [&](unsigned i, double speed) {
      if (!active || kind != module_kind::formant) {
        return voice.step + (speed - step);
      }
      return std::min(.5, std::abs(speed + input->frequency[i]));
    };
    for (unsigned i = 0; i < slice.frames; ++i) {
      const double bass = sub;
      const auto at = tune(i);
      const auto sample = at.tick(i, phase, side, report, &sub);
      if (!clock_only) {
        const auto rate = bandwidth(i, at.step);
        const double value = voice.sample(sample.main, sample.side, bass, rate, i);
        out.audio[i] = float(value * sample.ring);
        if (doubled) {
          const auto mid = middle.phase[i];
          middle.audio[i] =
              float(voice.sample(mid.main, mid.side, middle.bass[i], rate, i, .5));
        }
      }
    }
    finish([&](unsigned i, const sync_jump& change) {
      const auto at = tune(i);
      return change.cycle(
          voice, bandwidth(i, at.step), i, 1 - input->sync[i].remaining, doubled ? .5 : 1.
      );
    });
  };

  const auto shaped = [&](const auto& shape) {
    const projected_wave wave{
        shape, projected_cycle::voice{projector, shift.level, shift.pan}, spread
    };
    play(oscillator_voice{wave, step + shift.phase.step, side_rate + shift.phase.step, spread});
  };
  if (source.op) {
    return shaped(*source.op);
  }
  if (source.wrapped) {
    return shaped(*source.wrapped);
  }

  if (kind == module_kind::formant) {
    formant_wave cycle(formant, m, slice, step, side_rate);
    if (projector && !clock_only) {
      cycle.project(*projector, *source.packets, shift, spread);
    }
    return play(oscillator_voice{cycle, step, side_rate, spread});
  }

  if (classic) {
    const oscillator_voice voice{
        *classic,
        step + shift.phase.step,
        side_rate + shift.phase.step,
        spread,
        sub_rate,
        classic->sub
    };
    if (active || clock_only) {
      return play(voice);
    }
    const auto audio = std::span(out.audio).first(slice.frames);
    if (report) {
      return classic_run<true>(voice, *this, clock_at, !slice.glide.empty(), audio, shift);
    }
    return classic_run<false>(voice, *this, clock_at, !slice.glide.empty(), audio, shift);
  }

  const auto tick = [&](unsigned i) { return clock_at(i).tick(i, phase, side, report); };
  if (clock_only) {
    for (unsigned i = 0; i < slice.frames; ++i) {
      tick(i);
    }
    return;
  }

  if (auto* wave = source.harmonics) {
    wave->limit(harmonic_state::count(step));
    const harmonic_voice voice(*wave, m, spread);
    if (projector) {
      const projected_cycle::voice send{projector, shift.level, shift.pan};
      std::array<phase_sample, quantum> samples;
      for (unsigned i = 0; i < slice.frames; ++i) {
        samples[i] = tick(i);
      }
      voice.project(
          send,
          step + shift.phase.step,
          side_rate + shift.phase.step,
          std::span(samples).first(slice.frames),
          out
      );
      return;
    }
    voice.render(slice.frames, tick, out.audio, out.detail);
    if (doubled) {
      voice.render(slice.frames, midpoint_phase, middle.audio, middle.detail, .5);
    }
    return finish(
        [&](unsigned i, const sync_jump& change) {
          return voice.difference(change, i + 1 - input->sync[i].remaining);
        },
        true
    );
  }

  const projected_cycle::voice send{projector, shift.level, shift.pan};
  const auto& pulse = *source.pulse;
  pulse.render(std::span(out.audio).first(slice.frames), tick, rates, shift.phase.step, send);
  if (doubled) {
    pulse.render(
        std::span(middle.audio).first(slice.frames),
        midpoint_phase,
        rates,
        shift.phase.step,
        send
    );
  }
  finish([&](unsigned i, const sync_jump& change) {
    return pulse.difference(change, i, step + shift.phase.step, spread);
  });
}
} // namespace knf::dsp
