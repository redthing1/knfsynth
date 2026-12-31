#include "knf/dsp/sources/classic.hpp"
#include "knf/dsp/sources/formant.hpp"
#include "knf/dsp/sources/operator.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/voice.hpp"
#include "knf/dsp/sources/wrap.hpp"

namespace knf::dsp {
using signal::fraction;

// sample the difference of two phase-shifted sinusoids about the reset.
// the same recurrence supplies the forward and backward trajectories.
void sync_filter::add_tone(
    probes& change, double before, double after, double step, double cosine, double sine
) noexcept {
  const auto [s0, c0] = signal::sine.quadrature(fraction(before));
  const auto [s1, c1] = signal::sine.quadrature(fraction(after));
  const double x = cosine * (c1 - c0) + sine * (s1 - s0);
  const double y = sine * (c1 - c0) - cosine * (s1 - s0);
  const auto [ds, dc] = signal::sine.quadrature(fraction(step * sync_filter::spacing));

  constexpr unsigned centre = sync_filter::radius;
  change[centre] += x;
  double s = ds, c = dc;
  for (unsigned i = 1; i <= centre; ++i) {
    change[centre + i] += x * c + y * s;
    change[centre - i] += x * c - y * s;
    const double next = c * dc - s * ds;
    s = c * ds + s * dc;
    c = next;
  }
}

namespace {
using probes = sync_filter::probes;

probes cycle_difference(
    const phase_reset& event, double offset, double rate, const auto& wave, bool sliding = false
) noexcept {
  probes change{};
  const double from = event.before + offset;
  const double to = event.after + offset;
  if (from == to) {
    return change;
  }

  // when all layers turn together, above a quarter of the sample rate
  // only a fundamental remains. an octave lower, at most three tones fit.
  if (!sliding && std::abs(rate) > .25) {
    sync_filter::add_tone(change, from, to, rate, wave(0.), wave(.25));
  } else if (!sliding && std::abs(rate) >= .125) {
    constexpr double q = .707106781186547524;
    constexpr std::array<double, 8> cosines{1, q, 0, -q, -1, -q, 0, q};
    std::array<double, 8> cycle;
    for (unsigned i = 0; i < cycle.size(); ++i) {
      cycle[i] = wave(i * .125);
    }
    for (unsigned k = 1; k <= 3; ++k) {
      double real = 0, imag = 0;
      for (unsigned i = 0; i < cycle.size(); ++i) {
        real += cycle[i] * cosines[(k * i) % 8];
        imag += cycle[i] * cosines[(k * i + 6) % 8];
      }
      sync_filter::add_tone(change, from * k, to * k, rate * k, .25 * real, .25 * imag);
    }
  } else {
    for (unsigned i = 0; i < change.size(); ++i) {
      const double time = (double(i) - sync_filter::radius) * sync_filter::spacing;
      change[i] =
          wave(fraction(to + time * rate), time) - wave(fraction(from + time * rate), time);
    }
  }
  return change;
}

} // namespace

phase_reset::phase_reset(
    double& phase, double step, const sync_impulse& impulse, double origin
) noexcept {
  const double remaining = impulse.remaining;
  const double start = phase;
  const auto first = advance_phase(phase, step * (1 - remaining));
  before = phase;

  // when a natural wrap and a reset coincide, rounding must not turn a
  // partial reset into a jump or drop a clock going to the next source.
  constexpr double close = 1e-9;
  const double direction = step < 0 ? -1 : 1;
  const double relative = fraction(direction * (before - origin));
  const bool aligned = relative < close || relative > 1 - close;
  // the sine response moves early and late cycles in opposite directions.
  // at full depth the slope at the origin reaches zero without overshoot.
  double pulled = relative;
  if (impulse.pull) {
    pulled -= std::min(1.f, impulse.pull) * oscillator_input::pull_range *
              signal::sine.wrapped(relative);
  }
  const double restored = aligned ? 0 : (1. - std::min(1.f, impulse.hard)) * pulled;
  phase = fraction(origin + direction * restored);
  after = phase;

  const auto second = advance_phase(phase, step * remaining);
  const bool at_wrap =
      (step > 0 && before > 1 - close) || (step < 0 && start > close && before < close);
  const double earlier = (at_wrap ? 1 : first) * (1 - remaining);
  wrap = second ? 1 - remaining + second * remaining : earlier;
}

template <typename Wave>
sync_delta sync_jump::cycle(
    const oscillator_voice<Wave>& voice,
    double bandwidth,
    unsigned i,
    double time,
    double rate_scale
) const noexcept {
  const auto channel = [&](const phase_reset& reset, double step, double speed) {
    const auto read = [&](double p, double t = 0) {
      return voice.read(p, speed, i, time + t * rate_scale);
    };
    return cycle_difference(reset, offset, step, read, voice.relative_motion());
  };
  auto delta = channel(main, rate, bandwidth);
  probes other{}, low{};
  if (voice.spread) {
    other = channel(side, side_rate, voice.side_rate);
  }
  if (voice.sub.active()) {
    const double step = voice.sub_rate * rate_scale;
    if (voice.sub.shape(i)) {
      low = cycle_difference(bass, 0, step, [&](double p, double = 0) {
        return voice.sub.sample(p, voice.sub_rate, i);
      });
    } else {
      sync_filter::add_tone(low, bass.before, bass.after, step, 0, 1);
    }
  }
  for (unsigned k = 0; k < delta.size(); ++k) {
    delta[k] = voice.mix(delta[k], low[k], other[k], i);
  }
  return {delta, {}};
}

template sync_delta sync_jump::cycle(
    const oscillator_voice<classic_wave>&, double, unsigned, double, double
) const noexcept;
template sync_delta sync_jump::cycle(
    const oscillator_voice<formant_wave>&, double, unsigned, double, double
) const noexcept;
template sync_delta sync_jump::cycle(
    const oscillator_voice<projected_wave<operator_wave>>&, double, unsigned, double, double
) const noexcept;
template sync_delta sync_jump::cycle(
    const oscillator_voice<projected_wave<wrap_wave>>&, double, unsigned, double, double
) const noexcept;

sync_events::sync_events(const source_input* mod, unsigned frames) noexcept
    : input(mod && mod->synced ? mod : nullptr) {
  if (!input) {
    return;
  }
  if (input->window_count) {
    for (auto* band : {&audio, &side, &detail, &detail_side}) {
      std::fill_n(band->middle.begin(), frames, 0.f);
    }
  }
  // only reset samples own a correction. don't clear a full block of probes.
  for (unsigned i = 0; i < frames; ++i) {
    if (input->sync[i].active()) {
      offsets[count] = i;
      for (auto* band : {&audio, &side, &detail, &detail_side}) {
        band->changes[count] = {};
      }
      ++count;
    }
  }
}

void sync_events::add(unsigned index, const sync_delta& delta, ramp level, ramp pan) noexcept {
  const auto i = offsets[index];
  const auto at = [&](ramp value) {
    return value(i) + value.step * (1 - input->sync[i].remaining);
  };
  const auto mix = [&](channel& full, channel& band, double gain) {
    for (unsigned k = 0; k < delta.full.size(); ++k) {
      full.changes[index][k] += gain * delta.full[k];
      band.changes[index][k] += gain * delta.detail[k];
    }
  };
  mix(audio, detail, at(level));
  if (const auto width = at(pan)) {
    mix(side, detail_side, width);
  }
}

void sync_events::mix_midpoints(
    std::span<const float> full, std::span<const float> band, ramp level, ramp pan
) noexcept {
  const auto mix = [](sample_block& to, std::span<const float> from, ramp gain) {
    for (unsigned i = 0; i < from.size(); ++i) {
      to[i] += float(from[i] * (gain(i) + .5 * gain.step));
    }
  };
  mix(audio.middle, full, level);
  mix(detail.middle, band, level);
  if (pan.start || pan.step) {
    mix(side.middle, full, pan);
    mix(detail_side.middle, band, pan);
  }
}

namespace {

// the same window must reach the sampled wave and both sides of the
// fractional reset. scaling only the samples leaves the old edge audible.
void shape_cycle(
    sync_events& events, source_output& out, unsigned frames, bool split
) noexcept {
  const auto& input = *events.input;
  const auto windows = std::span(input.windows).first(input.window_count);

  // compensate a cosine window's rms once. overlapping clocks can narrow
  // the opening further without multiplying the boost.
  const auto envelope = [&](unsigned i, double time) {
    double peak = 0, scale = 1;
    for (const auto& window : windows) {
      const double depth = signal::unit(window.amount(i + time));
      peak = std::max(peak, depth);
      scale *= window.gain(i, time, depth);
    }
    return scale * (1 + peak) / std::sqrt(1 + .5 * peak * peak);
  };

  for (unsigned i = 0; i < frames; ++i) {
    const float first = float(envelope(i, 0));
    const float second = float(envelope(i, .5));
    const auto apply = [&](sample_block& samples, sync_events::channel& row) {
      samples[i] *= first;
      row.middle[i] *= second;
    };
    apply(out.audio, events.audio);
    if (out.stereo) {
      apply(out.side, events.side);
    }
    if (split) {
      apply(out.detail, events.detail);
      if (out.stereo) {
        apply(out.detail_side, events.detail_side);
      }
    }
  }

  for (unsigned n = 0; n < events.count; ++n) {
    const auto i = events.offsets[n];
    const double crossing = 1 - input.sync[i].remaining;
    for (unsigned k = 0; k < events.audio.changes[n].size(); ++k) {
      const double time = (double(k) - sync_filter::radius) * sync_filter::spacing * .5;
      const double scale = envelope(i, crossing + time);
      events.audio.changes[n][k] *= scale;
      events.side.changes[n][k] *= scale;
      events.detail.changes[n][k] *= scale;
      events.detail_side.changes[n][k] *= scale;
    }
  }
}

} // namespace

void sync_outputs::render(
    sync_events& events, const render_slice& slice, source_output& out, bool split, bool fresh
) noexcept {
  if (events.input && events.input->window_count) {
    shape_cycle(events, out, slice.frames, split);
  }

  const auto process = [&](sync_filter& filter,
                           sample_block& samples,
                           const sync_events::channel& channel,
                           bool enabled) {
    if (!enabled) {
      if (filter.active()) {
        filter = {};
      }
      return;
    }
    const auto* input = events.input;
    if (!input) {
      if (filter.active()) {
        filter.release({samples.data(), slice.frames});
      }
      return;
    }

    // ring modulation acts on the reconstructed output, after the reset.
    filter.begin(slice.rate, fresh);
    unsigned position = 0;
    const auto emit = [&](unsigned end) {
      for (; position < end; ++position) {
        auto& sample = samples[position];
        const auto filtered = input->window_count
                                  ? filter.push(sample, channel.middle[position])
                                  : filter.push(sample);
        sample = filtered * input->ring[position];
      }
    };
    for (unsigned n = 0; n < events.count; ++n) {
      const auto i = events.offsets[n];
      emit(i + 1);
      filter.insert(input->sync[i].remaining, channel.changes[n], input->window_count != 0);
    }
    emit(slice.frames);
  };

  process(audio, out.audio, events.audio, true);
  process(side, out.side, events.side, out.stereo);
  process(detail, out.detail, events.detail, split);
  process(detail_side, out.detail_side, events.detail_side, split && out.stereo);
}

} // namespace knf::dsp
