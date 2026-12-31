#include "knf/dsp/peak.hpp"
#include "knf/dsp/signal.hpp"

#include <algorithm>
#include <cmath>

namespace knf::dsp {

peak_response::peak_response(const control_values& m, double fundamental) noexcept
    : peak_response(fundamental, m.peak_ratio(), m.peak_width(), m.peak_gain()) {}

peak_response::peak_response(double frequency, double bandwidth) noexcept {
  const double angle = signal::tau * std::min(.49, frequency);
  centre = std::cos(angle);
  turn = std::sin(angle);

  const double band = std::min(.45, bandwidth);
  const double tangent = std::tan(signal::pi * band);
  width = (1 - tangent) / (1 + tangent);
  spread = std::sqrt((1 - width) * (1 + width));
  share = .5;
}

peak_response::peak_response(
    double fundamental, double ratio, double bandwidth, double gain
) noexcept
    : peak_response(fundamental * ratio, fundamental * bandwidth) {
  const double at = fundamental * ratio;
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
float peak_memory::step(float input, const peak_response& p, float* band) noexcept {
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

// interpolating the two reflection matrices keeps them contractive.
peak_sweep::peak_sweep(
    peak_response& current, const peak_response& target, unsigned frames, unsigned remaining
) noexcept
    : centre(ramp::to(current.centre, target.centre, frames, remaining)),
      turn(ramp::to(current.turn, target.turn, frames, remaining)),
      width(ramp::to(current.width, target.width, frames, remaining)),
      spread(ramp::to(current.spread, target.spread, frames, remaining)),
      amount(ramp::to(current.amount, target.amount, frames, remaining)),
      share(ramp::to(current.share, target.share, frames, remaining)) {}

} // namespace knf::dsp
