#include "knf/dsp/sources/harmonics.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/spectrum.hpp"

#include <algorithm>
#include <cmath>

namespace knf::dsp {

void harmonic_state::update(
    const control_values& m, const harmonic_frames& data, const render_slice& slice, bool fresh
) noexcept {
  const bool edited = shape != data || tilt != m.tilt() || odd != m.odd();
  const bool changed = edited || morph != m.morph();
  const bool start = fresh || morph < 0;
  const bool moving = fade.step != 0;

  // one ramp serves all members. a new command can arrive partway
  // through it, so take the current position before setting the next.
  const double from = remaining;
  if (start || changed) {
    remaining = start ? 0. : 1.;
  }
  fade = remaining ? slice.ramp_to(remaining, 0) : ramp{};
  if (changed || (moving && !fade.step)) {
    roll = unset;
  }
  if (!changed) {
    return;
  }

  // morphing costs one interpolation per partial. rebuild the endpoints
  // only when the drawing or the spectral balance changes.
  if (edited) {
    // bend the existing morph control so a hand, a contour or a pattern
    // can travel in either direction without starting a second clock.
    if (shape.pace != data.pace) {
      for (unsigned i = 0; i < pace.size(); ++i) {
        pace[i] = data.pace[i] ? signal::factor(100 * data.pace[i]) : 0;
      }
    }
    shape = data;
    tilt = m.tilt();
    odd = m.odd();

    for (unsigned i = 0; i < base.size(); ++i) {
      const double gain = emphasis(tilt, odd, i);
      base[i] = data.tones[0][i] * gain;
      delta[i] = (data.tones[1][i] * gain - base[i]) * .01;
    }
  }

  morph = m.morph();
  for (unsigned i = 0; i < levels.size(); ++i) {
    const double previous = levels[i] + from * change[i];
    const double at = pace[i] ? 100 * signal::bend(.01 * morph, pace[i]) : morph;
    levels[i] = base[i] + at * delta[i];
    change[i] = previous - levels[i];
  }
}

void harmonic_state::limit(unsigned count) noexcept {
  if (roll == count) {
    return;
  }
  roll = count;
  last = 0;
  partition = unset;

  // the energy of a moving spectrum is quadratic. each pitch has
  // its own band limit, so calculate the coefficients after truncation.
  const auto& all = ensemble ? *ensemble : *this;
  power = slope = curve = 0;
  for (unsigned i = 0; i < roll; ++i) {
    const double level = all.levels[i];
    const double delta = fade.step ? all.change[i] : 0;
    power += level * level;
    slope += 2 * level * delta;
    curve += delta * delta;
    if (level || delta) {
      last = i + 1;
    }
  }
  if (power <= 1 && power + slope + curve <= 1) {
    curve = 0;
  }
  scale = .92 / std::sqrt(std::max(1., power));
}

void harmonic_state::band::prepare(
    std::span<const double> amplitudes, std::span<const double> change, unsigned start
) noexcept {
  highest = unsigned(amplitudes.size());
  while (highest > start && !amplitudes[highest - 1] &&
         (change.empty() || !change[highest - 1])) {
    --highest;
  }
  if (highest <= start) {
    highest = 0;
    return;
  }

  // every harmonic visits the same grid in a different order. reuse its
  // sine values for both the target and the distance from the last spectrum.
  const auto draw = [&](auto base, std::span<float> distances, unsigned length) {
    std::array<double, decltype(cycle)::max_length> unit;
    for (unsigned i = 0; i < length; ++i) {
      unit[i] = signal::sine.wrapped(double(i) / length);
    }

    for (unsigned i = 0; i < base.size(); ++i) {
      unsigned t = ((start + 1) * i) % length;
      double value = 0., delta = 0.;
      for (unsigned j = start; j < highest; ++j) {
        const double tone = unit[t];
        t += i;
        if (t >= length) {
          t -= length;
        }
        value += amplitudes[j] * tone;
        if (!distances.empty()) {
          delta += change[j] * tone;
        }
      }
      base[i] = float(value);
      if (!distances.empty()) {
        distances[i] = float(delta);
      }
    }
  };

  cycle.prepare_odd(highest, [&](auto samples, unsigned length) {
    if (change.empty()) {
      draw(samples, {}, length);
      return;
    }
    offset.prepare_odd(highest, [&](auto offsets, unsigned) {
      draw(samples, offsets, length);
    });
  });
}

void harmonic_state::prepare(unsigned split) noexcept {
  if (partition == split) {
    return;
  }
  partition = split;
  const auto active = std::span(levels).first(last);
  const auto offsets = std::span(change).first(fade.step ? last : 0);
  lower.prepare(active.first(std::min(last, split)), offsets, 0);
  upper.prepare(active, offsets, split);
}

void harmonic_voice::project(
    const projected_cycle::voice& send,
    double step,
    double side_rate,
    std::span<phase_sample> samples,
    source_output& out
) const noexcept {
  wave.prepare(split);
  const double other = .5 * spread * side_level;

  const auto fundamental = [](double phase) { return signal::sine.wrapped(phase); };

  bool direct = false;
  for (unsigned i = 0; i < samples.size(); ++i) {
    auto& sample = samples[i];
    const double amount = send.cycle->control(wave.fade, i);
    const double main = wave.gain(amount) * (1 - .5 * spread);
    const auto play = [&]<bool detail>(const harmonic_state::band& band, double level) {
      if (!level || !band.highest) {
        return;
      }
      const auto read = [&](const auto& table) {
        send.smooth<detail>(i, sample.main, step, main * level, band.highest, table);
      };
      if (amount) {
        read([&](double p) { return band.cycle.blend(p, band.offset, amount); });
      } else {
        read(band.cycle);
      }
    };
    play.template operator()<false>(wave.lower, low);
    play.template operator()<true>(wave.upper, top);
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

sync_delta harmonic_voice::difference(const sync_jump& jump, double at) const noexcept {
  const auto& [main, pair, bass, offset, rate, side_rate] = jump;
  const double amount = spread * .5;
  const double mix = wave.fade.start + wave.fade.step * at;
  const double scale = wave.gain(mix);
  sync_delta delta{};
  for (unsigned i = 0; i < wave.last; ++i) {
    const unsigned k = i + 1;
    const bool detail = i >= split;
    const double weight = wave.levels[i] + mix * wave.change[i];
    const double level = weight * scale * (detail ? top : low) * (1 - amount);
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
