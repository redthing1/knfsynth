#include "knf/dsp/sources/classic.hpp"
#include "knf/dsp/sources/formant.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/voice.hpp"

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
    const phase_reset& event, double offset, double rate, const auto& wave
) noexcept {
  probes change{};
  const double from = event.before + offset;
  const double to = event.after + offset;
  if (from == to) {
    return change;
  }

  // above a quarter of the sample rate the already bandlimited cycle
  // has only a fundamental. one octave lower, at most three tones fit.
  if (std::abs(rate) > .25) {
    sync_filter::add_tone(change, from, to, rate, wave(0.), wave(.25));
  } else if (std::abs(rate) >= .125) {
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
      change[i] = wave(fraction(to + time * rate)) - wave(fraction(from + time * rate));
    }
  }
  return change;
}

} // namespace

phase_reset::phase_reset(
    double& phase, double step, double amount, double remaining, double origin
) noexcept {
  const double start = phase;
  const auto first = advance_phase(phase, step * (1 - remaining));
  before = phase;

  // when a natural wrap and a reset coincide, rounding must not turn a
  // partial reset into a jump or drop a clock going to the next source.
  constexpr double close = 1e-9;
  const double direction = step < 0 ? -1 : 1;
  const double relative = fraction(direction * (before - origin));
  const bool aligned = relative < close || relative > 1 - close;
  const double restored = aligned ? 0 : (1 - std::min(1., amount)) * relative;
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
    const oscillator_voice<Wave>& voice, double bandwidth, unsigned i
) const noexcept {
  auto delta = cycle_difference(main, offset, rate, [&](double p) {
    return voice.wave(p, bandwidth, i);
  });
  probes other{}, low{};
  if (voice.spread) {
    other = cycle_difference(side, offset, side_rate, [&](double p) {
      return voice.wave(p, voice.side_rate, i);
    });
  }
  if (voice.sub) {
    sync_filter::add_tone(low, bass.before, bass.after, .5 * voice.step, 0, 1);
  }
  for (unsigned k = 0; k < delta.size(); ++k) {
    delta[k] = voice.mix(delta[k], low[k], other[k]);
  }
  return {delta, {}};
}

template sync_delta sync_jump::cycle(
    const oscillator_voice<classic_wave>&, double, unsigned
) const noexcept;
template sync_delta sync_jump::cycle(
    const oscillator_voice<formant_wave>&, double, unsigned
) const noexcept;

sync_events::sync_events(const source_input* mod, unsigned frames) noexcept
    : input(mod && mod->synced ? mod : nullptr) {
  if (!input) {
    return;
  }
  // only reset samples own a correction. don't clear a full block of probes.
  for (unsigned i = 0; i < frames; ++i) {
    if (input->sync[i] > 0) {
      offsets[count] = i;
      audio[count] = side[count] = detail[count] = detail_side[count] = {};
      ++count;
    }
  }
}

void sync_events::add(unsigned index, const sync_delta& delta, ramp level, ramp pan) noexcept {
  const auto i = offsets[index];
  const auto at = [&](ramp value) { return value(i) + value.step * (1 - input->remaining[i]); };
  const auto mix = [&](channel& full, channel& band, double gain) {
    for (unsigned k = 0; k < delta.full.size(); ++k) {
      full[index][k] += gain * delta.full[k];
      band[index][k] += gain * delta.detail[k];
    }
  };
  mix(audio, detail, at(level));
  if (const auto width = at(pan)) {
    mix(side, detail_side, width);
  }
}

void sync_outputs::render(
    const sync_events& events,
    const render_slice& slice,
    source_output& out,
    bool split,
    bool fresh
) noexcept {
  const auto process = [&](sync_filter& filter,
                           sample_block& samples,
                           const sync_events::channel& changes,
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
        samples[position] = filter.push(samples[position]) * input->ring[position];
      }
    };
    for (unsigned n = 0; n < events.count; ++n) {
      const auto i = events.offsets[n];
      emit(i + 1);
      filter.insert(input->remaining[i], changes[n]);
    }
    emit(slice.frames);
  };

  process(audio, out.audio, events.audio, true);
  process(side, out.side, events.side, out.stereo);
  process(detail, out.detail, events.detail, split);
  process(detail_side, out.detail_side, events.detail_side, split && out.stereo);
}

} // namespace knf::dsp
