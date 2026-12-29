#include "knf/dsp/sources/harmonics.hpp"
#include "knf/dsp/sources/spectrum.hpp"
#include "knf/dsp/sources/sync.hpp"

#include <algorithm>
#include <cmath>

namespace knf::dsp {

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

} // namespace knf::dsp
