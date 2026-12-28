#include "knf/dsp/sources/classic.hpp"
#include "knf/dsp/sources/formant.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/voice.hpp"

namespace knf::dsp {
namespace {

using signal::fraction;
using probes = sync_filter::probes;

// sample the difference of two phase-shifted sinusoids about the reset.
// the same recurrence supplies the forward and backward trajectories.
void add_tone(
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
    add_tone(change, from, to, rate, wave(0.), wave(.25));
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
      add_tone(change, from * k, to * k, rate * k, .25 * real, .25 * imag);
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
void oscillator_state::render_synced(
    const oscillator_voice<Wave>& voice, sync_block block
) noexcept {
  const auto& [slice, input, out, offset, clock_only] = block;
  const double bass_rate = .5 * voice.step;
  if (clock_only && sync.active()) {
    sync = {};
  }

  for (unsigned i = 0; i < slice.frames; ++i) {
    const double rate = voice.step + input.frequency[i];
    const double bandwidth = std::min(.5, std::abs(rate));
    const double shift = offset(i) + input.phase[i];
    if (!clock_only) {
      const auto raw = voice.sample(fraction(phase + shift), side + shift, sub, bandwidth, i);
      out.audio[i] = sync.push(float(raw)) * input.ring[i];
    }

    const double depth = input.sync[i];
    if (!depth) {
      out.wrap[i] = advance_phase(phase, rate);
      side = fraction(side + voice.side_rate);
      sub = fraction(sub + bass_rate);
      continue;
    }

    const double remaining = input.remaining[i];
    const phase_reset main(phase, rate, depth, remaining);
    const phase_reset pair(side, voice.side_rate, depth, remaining, .13);
    const phase_reset bass(sub, bass_rate, depth, remaining);
    out.wrap[i] = main.wrap;
    if (clock_only) {
      continue;
    }

    // only the accumulator resets. the patch phase and unison offset
    // continue across the crossing, including the current scatter ramp.
    const double at = shift + (1 - remaining) * offset.step;
    auto delta = cycle_difference(main, at, rate + offset.step, [&](double p) {
      return voice.wave(p, bandwidth, i);
    });
    probes other{}, low{};
    if (voice.spread) {
      other = cycle_difference(pair, at, voice.side_rate + offset.step, [&](double p) {
        return voice.wave(p, voice.side_rate, i);
      });
    }
    if (voice.sub) {
      add_tone(low, bass.before, bass.after, bass_rate, 0, 1);
    }
    for (unsigned k = 0; k < delta.size(); ++k) {
      delta[k] = voice.mix(delta[k], low[k], other[k]);
    }
    sync.insert(remaining, delta);
  }
}

template void oscillator_state::render_synced(
    const oscillator_voice<classic_wave>&, sync_block
) noexcept;
template void oscillator_state::render_synced(
    const oscillator_voice<formant_wave>&, sync_block
) noexcept;

} // namespace knf::dsp
