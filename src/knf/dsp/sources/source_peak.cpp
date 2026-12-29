#include "knf/dsp/sources/source_peak.hpp"
#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/source.hpp"

#include <algorithm>
#include <cmath>

namespace knf::dsp {

peak_response::peak_response(const control_values& m, double fundamental) noexcept {
  const double at = fundamental * m.peak_ratio();
  const double angle = signal::tau * std::min(.49, at);
  centre = std::cos(angle);
  turn = std::sin(angle);

  const double band = std::min(.45, fundamental * m.peak_width());
  const double tangent = std::tan(signal::pi * band);
  width = (1 - tangent) / (1 + tangent);
  spread = std::sqrt((1 - width) * (1 + width));

  // disappear over the last few percent of the band instead of
  // folding the selected harmonic back into the audible range.
  const double fade = signal::smoothstep(signal::unit((.49 - at) / .05));
  amount = .5 * (signal::gain(m.peak_gain()) - 1) * fade;
}

double peak_response::decibels(double normalized_frequency) const noexcept {
  if (normalized_frequency <= 0 || normalized_frequency >= .5 || !amount) {
    return 0;
  }

  const double phase = signal::tau * normalized_frequency;
  const double detune = (1 + width) * (std::cos(phase) - centre);
  const double band = (1 - width) * std::sin(phase);
  const double boosted = (1 + 2 * amount) * band;
  const double power = detune * detune;
  return 10 * std::log10((power + boosted * boosted) / (power + band * band));
}

// the difference from a second-order allpass isolates a band with unity
// gain at its centre. both junctions preserve energy, so moving the peak
// rapidly cannot amplify the stored signal.
float source_peak::memory::step(float input, const peak_response& p) noexcept {
  const double rotated = p.width * input + p.spread * outer;
  const double next = p.spread * input - p.width * outer;
  outer = p.turn * inner - p.centre * next;
  inner = p.centre * inner + p.turn * next;
  return float(input + p.amount * (input - rotated));
}

void source_peak::render(
    const control_values& m,
    const render_slice& slice,
    source_output& out,
    bool split,
    bool fresh
) noexcept {
  const peak_response target(m, tuned_hz(m, slice.hz) / slice.rate);
  if (!running) {
    running = true;
    current = target;
    if (!fresh) {
      current.amount = 0;
    }
  }

  // interpolating the two reflection matrices is contractive. ramp each
  // over the original control interval even when MIDI splits a render.
  const auto centre = slice.ramp_to(current.centre, target.centre);
  const auto turn = slice.ramp_to(current.turn, target.turn);
  const auto width = slice.ramp_to(current.width, target.width);
  const auto spread = slice.ramp_to(current.spread, target.spread);
  const auto amount = slice.ramp_to(current.amount, target.amount);

  peak_response p;
  for (unsigned i = 0; i < slice.frames; ++i) {
    p.centre = centre(i);
    p.turn = turn(i);
    p.width = width(i);
    p.spread = spread(i);
    p.amount = amount(i);
    out.audio[i] = main.step(out.audio[i], p);
    if (out.stereo) {
      out.side[i] = side.step(out.side[i], p);
    }
    if (split) {
      out.detail[i] = group.step(out.detail[i], p);
      if (out.stereo) {
        out.detail_side[i] = group_side.step(out.detail_side[i], p);
      }
    }
  }

  if (!out.stereo) {
    side = group_side = {};
  }
  if (!split) {
    group = group_side = {};
  }
  if (!slice.remaining && !target.amount) {
    *this = {};
  }
}

} // namespace knf::dsp
