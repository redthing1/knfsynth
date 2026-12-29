#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/classic.hpp"
#include "knf/dsp/sources/formant.hpp"
#include "knf/dsp/sources/pulse.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/table_voice.hpp"
#include "knf/dsp/sources/voice.hpp"

#include <utility>

namespace knf::dsp {
namespace {
using signal::fraction;
using signal::sine;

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

  double phase_offset(unsigned i) const noexcept {
    const double start = offset(i);
    return input ? input->phase[i] + start : start;
  }

#if defined(NDEBUG) && !defined(__clang__) && __has_cpp_attribute(gnu::always_inline)
  [[gnu::always_inline]]
#endif
  phase_sample tick(
      unsigned i, double& main, double& side, bool report, double* sub = nullptr
  ) const noexcept {
    const double turn = phase_offset(i);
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
    std::span<float> out,
    const member_shift& shift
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

  voice.wave.render(std::span(main).first(out.size()), voice.step, shift, voice.mix(1, 0, 0));
  if (voice.spread) {
    voice.wave.render(
        std::span(side).first(out.size()), voice.side_rate, shift, voice.mix(0, 0, 1)
    );
  }

  for (unsigned i = 0; i < out.size(); ++i) {
    const double value =
        voice.mix(main[i], voice.sub ? bass[i] : 0, voice.spread ? side[i] : 0);
    out[i] = float(value * (clock.input ? clock.input->ring[i] : 1.));
  }
}

} // namespace

double tuned_hz(const control_values& m, double reference) noexcept {
  const double base = reference * m.ratio() * std::exp2((m.pitch() + m.cents() * .01) / 12);
  // the next oscillator can use this result as its own pitch reference.
  return std::max(.001, base + m.offset_hz());
}

void oscillator_state::render(
    const oscillator_source& source,
    const render_slice& slice,
    source_output& out,
    member_shift shift,
    member_mode mode
) noexcept {
  const auto& [model, wave, classic, input, table, changes, pulse, trace, idle_frames, launch, projector, packets] =
      source;
  const bool clock_only = mode == member_mode::clock;
  const bool report = mode != member_mode::pair;
  const auto& [m, drawing] = model;
  const auto kind = m.kind();
  const oscillator_rates rates(m, slice);
  const auto& [step, spread, side_rate] = rates;

  // coast at the last natural pitch, without inventing modulation or sync
  // during silence. a new clock runs from frame zero at its first pitch.
  if (idle_frames) {
    const double cycles = idle_frames * (last_step ? last_step : step);
    phase = fraction(phase + cycles);
    side = fraction(side + idle_frames * (last_side_rate ? last_side_rate : side_rate));
    sub = fraction(sub + cycles * .5);
  }
  last_step = step;
  last_side_rate = side_rate;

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
  if (launch) {
    const double start = fraction(phase + clock.phase_offset(0));
    launch[shift.slot] = std::uint8_t(unsigned(start * 256 + .5));
  }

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
    const table_tuning tuning{rates, clock_only, trace};
    table_voice voice(model, slice, tuning, shift, position, table);
    const bool split = shift.read == table_output::split;
    std::array<phase_sample, quantum> samples;

    const auto scan = [&]<bool modulated>(const phase_clock& playing) {
      // keep both clocks local through the scan, including resets.
      double first = phase, second = side;
      const auto write = [&](unsigned i, table_scan::outputs frame, double weight = 1.) {
        out.audio[i] = float(frame.full * weight);
        if (split) {
          out.detail[i] = float(frame.selected * weight);
        }
      };

      if (!modulated && !clock_only && voice.can_stream()) {
        const auto path = voice.plan();
        const auto stream = [&]<std::size_t n>() {
          // finish both clocks before the row reads. this keeps the warp
          // arithmetic out of the interpolation loop.
          std::array<table_warp::projection, quantum> projected;
          for (unsigned i = 0; i < slice.frames; ++i) {
            phase_sample sample{};
#if defined(NDEBUG) && __has_cpp_attribute(clang::always_inline)
            [[clang::always_inline]]
#endif
            sample = playing.tick(i, first, second, report);
            projected[i] = path.project<n>(i, sample.main, sample.side);
          }

          for (unsigned i = 0; i < slice.frames; ++i) {
            write(i, path.read<n>(i, projected[i], n == 2 ? spread : 0.));
          }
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
          const auto sample = playing.tick(i, first, second, report);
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
        }
      }
      phase = first;
      side = second;
    };

    // choose once per slice. a steady stack needs no input, sync or
    // projection checks per sample.
    if (input || projector || clock.offset.step) {
      scan.template operator()<true>(clock);
    } else {
      scan.template operator()<false>(
          phase_clock{nullptr, out.wrap, {origin}, step, side_rate}
      );
    }

    if (projector && !clock_only) {
      const projected_cycle::voice send{projector, shift.level, shift.pan, 1.};
      const auto played = std::span(samples).first(slice.frames);
      if (split) {
        voice.project<true>(send, played, rates, shift.phase.step);
      } else {
        voice.project<false>(send, played, rates, shift.phase.step);
      }
      return;
    }
    return finish([&](unsigned i, const sync_jump& change) {
      return voice.difference(i, change);
    });
  }

  const auto play = [&](const auto& voice) {
    // classic already measures both clocks, including through a reset.
    const auto bandwidth = [&](unsigned i) {
      return active && !classic ? std::min(.5, std::abs(step + input->frequency[i])) : step;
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
    formant_wave cycle(formant, m, slice, step, side_rate);
    if (projector && !clock_only) {
      cycle.project(*projector, *packets, shift, spread);
    }
    return play(oscillator_voice{cycle, step, side_rate, spread, 0.});
  }

  if (classic) {
    const oscillator_voice voice{*classic, step, side_rate, spread, m.sub()};
    if (active || clock_only) {
      return play(voice);
    }
    const auto audio = std::span(out.audio).first(slice.frames);
    if (report) {
      return classic_run<true>(voice, *this, clock, audio, shift);
    }
    return classic_run<false>(voice, *this, clock, audio, shift);
  }

  const auto tick = [&](unsigned i) { return clock.tick(i, phase, side, report); };
  if (clock_only) {
    for (unsigned i = 0; i < slice.frames; ++i) {
      tick(i);
    }
    return;
  }

  if (wave) {
    wave->update(m, drawing_as<harmonic_frames>(drawing), harmonic_state::count(step));
    const harmonic_voice voice(*wave, m, spread);
    if (projector) {
      const projected_cycle::voice send{projector, shift.level, shift.pan, 1.};
      std::array<phase_sample, quantum> samples;
      for (unsigned i = 0; i < slice.frames; ++i) {
        samples[i] = tick(i);
      }
      voice.project(
          *wave,
          send,
          step + shift.phase.step,
          side_rate + shift.phase.step,
          std::span(samples).first(slice.frames),
          out
      );
      return;
    }
    voice.render(slice.frames, tick, out.audio, out.detail);
    return finish([&](unsigned, const sync_jump& change) { return voice.difference(change); });
  }

  const projected_cycle::voice send{projector, shift.level, shift.pan, 1.};
  pulse->render(std::span(out.audio).first(slice.frames), tick, rates, shift.phase.step, send);
  finish([&](unsigned i, const sync_jump& change) {
    return pulse->difference(change, i, step + shift.phase.step, spread);
  });
}
} // namespace knf::dsp
