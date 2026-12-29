#include "knf/dsp/sources/source_peak.hpp"
#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/source.hpp"

#include <algorithm>
#include <cmath>

namespace knf::dsp {

peak_response::peak_response(const control_values& m, double fundamental) noexcept
    : peak_response(fundamental, m.peak_ratio(), m.peak_width(), m.peak_gain()) {}

peak_response::peak_response(
    double fundamental, double ratio, double bandwidth, double gain
) noexcept {
  const double at = fundamental * ratio;
  const double angle = signal::tau * std::min(.49, at);
  centre = std::cos(angle);
  turn = std::sin(angle);

  const double band = std::min(.45, fundamental * bandwidth);
  const double tangent = std::tan(signal::pi * band);
  width = (1 - tangent) / (1 + tangent);
  spread = std::sqrt((1 - width) * (1 + width));

  // disappear over the last few percent of the band instead of
  // folding the selected harmonic back into the audible range.
  const double fade = signal::smoothstep(signal::unit((.49 - at) / .05));
  share = .5 * fade;
  amount = share * (signal::gain(gain) - 1);
}

double peak_response::fraction(double frequency) const noexcept {
  if (frequency <= 0 || frequency >= .5) {
    return 0;
  }

  const double phase = signal::tau * frequency;
  const double detune = (1 + width) * (std::cos(phase) - centre);
  const double band = (1 - width) * std::sin(phase);
  return band * band / (detune * detune + band * band);
}

double peak_response::decibels(double normalized_frequency) const noexcept {
  const double boost = 1 + 2 * amount;
  return 10 * std::log10(1 + (boost * boost - 1) * fraction(normalized_frequency));
}

double peak_response::band_gain(double normalized_frequency) const noexcept {
  return 2 * (share + amount) * std::sqrt(fraction(normalized_frequency));
}

// the difference from a second-order allpass isolates a band with unity
// gain at its centre. both junctions preserve energy, so moving the peak
// rapidly cannot amplify the stored signal.
float source_peak::memory::step(float input, const peak_response& p, float* band) noexcept {
  const double rotated = p.width * input + p.spread * outer;
  const double next = p.spread * input - p.width * outer;
  outer = p.turn * inner - p.centre * next;
  inner = p.centre * inner + p.turn * next;
  // both outputs use the same filter state. taking out the band leaves
  // a notch whose level is independent of the peak's gain.
  const double difference = input - rotated;
  if (band) {
    *band = float((p.share + p.amount) * difference);
  }
  return float(input + p.amount * difference);
}

void source_peak::render(
    const control_values& m,
    const render_slice& slice,
    source_output& out,
    peak_route route,
    bool fresh
) noexcept {
  const peak_response target(m, tuned_hz(m, slice.hz) / slice.rate);
  process(target, slice, out, route, fresh);
}

void source_peak::listen(
    const control_values& m, const render_slice& slice, source_output& out, double ratio
) noexcept {
  // hear the spectrum as drawn, including the existing peak. never feed
  // the sweep back into a linked oscillator or the actual band outlet.
  const peak_response target(tuned_hz(m, slice.hz) / slice.rate, ratio, m.peak_width(), 0);
  process(target, slice, out, peak_route::probe, true);
  out.monitor = source_tap::preview;
}

void source_peak::process(
    const peak_response& target,
    const render_slice& slice,
    source_output& out,
    peak_route route,
    bool fresh
) noexcept {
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
  const auto share = slice.ramp_to(current.share, target.share);
  const bool split = route == peak_route::band;

  peak_response p;
  for (unsigned i = 0; i < slice.frames; ++i) {
    p.centre = centre(i);
    p.turn = turn(i);
    p.width = width(i);
    p.spread = spread(i);
    p.amount = amount(i);
    p.share = share(i);
    if (route == peak_route::probe) {
      main.step(out.audio[i], p, &out.preview[i]);
      if (out.stereo) {
        side.step(out.side[i], p, &out.preview_side[i]);
      }
      continue;
    }
    out.audio[i] = main.step(out.audio[i], p, split ? &out.detail[i] : nullptr);
    if (out.stereo) {
      out.side[i] = side.step(out.side[i], p, split ? &out.detail_side[i] : nullptr);
    }
    if (route == peak_route::group) {
      out.detail[i] = group.step(out.detail[i], p);
      if (out.stereo) {
        out.detail_side[i] = group_side.step(out.detail_side[i], p);
      }
    }
  }

  if (!out.stereo) {
    side = group_side = {};
  }
  if (route != peak_route::group) {
    group = group_side = {};
  }
  if (!slice.remaining && !target.amount && !split && route != peak_route::probe) {
    *this = {};
  }
}

} // namespace knf::dsp
