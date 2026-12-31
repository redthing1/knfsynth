#include "knf/dsp/sources/harmonics.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/spectrum.hpp"

#include <algorithm>
#include <cmath>

namespace knf::dsp {

void harmonic_state::update(
    const control_values& m, const harmonic_frames& data, unsigned count
) noexcept {
  // morphing costs one interpolation per partial. rebuild the endpoints
  // only when the drawing or the spectral balance changes.
  if (shape != data || tilt != m.tilt() || odd != m.odd()) {
    // the guide bends the shared morph position. the player can read it
    // backwards or stop halfway without starting a second clock.
    if (shape.pace != data.pace) {
      for (unsigned i = 0; i < pace.size(); ++i) {
        pace[i] = data.pace[i] ? signal::factor(100 * data.pace[i]) : 0;
      }
    }
    shape = data;
    tilt = m.tilt();
    odd = m.odd();
    morph = -1;

    for (unsigned i = 0; i < base.size(); ++i) {
      const double gain = emphasis(tilt, odd, i);
      base[i] = data.tones[0][i] * gain;
      delta[i] = (data.tones[1][i] * gain - base[i]) * .01;
    }
  }

  if (morph == m.morph() && roll == count) {
    return;
  }

  morph = m.morph();
  roll = count;
  last = 0;
  partition = unset;
  double power = 0;
  for (unsigned i = 0; i < roll; ++i) {
    const double at = pace[i] ? 100 * signal::bend(.01 * morph, pace[i]) : morph;
    levels[i] = base[i] + at * delta[i];
    power += levels[i] * levels[i];
    // isolate after measuring the whole spectrum so the bar retains
    // its actual share of this note, even through a unison stack.
    if (only && only != i + 1) {
      levels[i] = 0;
    }
    if (levels[i]) {
      last = i + 1;
    }
  }
  scale = .92 / std::sqrt(std::max(1., power));
}

void harmonic_state::band::prepare(
    std::span<const double> amplitudes, unsigned start
) noexcept {
  highest = unsigned(amplitudes.size());
  while (highest > start && !amplitudes[highest - 1]) {
    --highest;
  }
  if (highest <= start) {
    highest = 0;
    return;
  }

  cycle.prepare_odd(highest, [&](auto samples, unsigned length) {
    for (unsigned i = 0; i < samples.size(); ++i) {
      const double phase = double(i) / length;
      double value = 0;
      for (unsigned j = start; j < highest; ++j) {
        if (amplitudes[j]) {
          value += amplitudes[j] * signal::sine((j + 1) * phase);
        }
      }
      samples[i] = float(value);
    }
  });
}

void harmonic_state::prepare(unsigned split) noexcept {
  if (partition == split) {
    return;
  }
  partition = split;
  const auto active = std::span(levels).first(last);
  lower.prepare(active.first(std::min(last, split)), 0);
  upper.prepare(active, split);
}

void harmonic_voice::project(
    harmonic_state& wave,
    const projected_cycle::voice& send,
    double step,
    double side_rate,
    std::span<phase_sample> samples,
    source_output& out
) const noexcept {
  wave.prepare(split);
  const double main = scale * (1 - .5 * spread);
  const double other = .5 * spread * side_level;

  const auto fundamental = [](double phase) { return signal::sine.wrapped(phase); };

  bool direct = false;
  for (unsigned i = 0; i < samples.size(); ++i) {
    auto& sample = samples[i];
    if (low && wave.lower.highest) {
      send.smooth(i, sample.main, step, main * low, wave.lower.highest, wave.lower.cycle);
    }
    if (top && wave.upper.highest) {
      send.smooth<true>(i, sample.main, step, main * top, wave.upper.highest, wave.upper.cycle);
    }
    if (other) {
      send.smooth(i, signal::fraction(sample.side), side_rate, other, 1., fundamental);
    }
    sample.ring *= send.cycle->direct(i);
    direct |= sample.ring != 0;
  }

  // only the crossfade needs the original additive sum.
  const auto n = unsigned(samples.size());
  if (direct) {
    render(n, [&](unsigned i) { return samples[i]; }, out.audio, out.detail);
  } else {
    std::fill_n(out.audio.begin(), n, 0.f);
    std::fill_n(out.detail.begin(), n, 0.f);
  }
}

sync_delta harmonic_voice::difference(const sync_jump& change) const noexcept {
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
  if (amount && side_level) {
    sync_filter::add_tone(
        delta.full, pair.before + offset, pair.after + offset, side_rate, 0, amount * side_level
    );
  }
  for (unsigned i = 0; i < delta.full.size(); ++i) {
    delta.full[i] += delta.detail[i];
  }
  return delta;
}

} // namespace knf::dsp
