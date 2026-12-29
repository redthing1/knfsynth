#include "knf/dsp/effects/svf.hpp"

namespace knf::dsp {
namespace {

double damping_for(const control_values& settings) noexcept {
  const double resonance = settings.q() * .01;
  return 1 / (.51 + 12 * (resonance * resonance));
}

struct vowel_mix {
  double first{.85}, second{.65};

  explicit vowel_mix(double balance) noexcept {
    if (!balance) {
      return;
    }

    // keep the original centre and the summed power of two separated bands.
    const double power = first * first + second * second;
    first *= 1 - .01 * balance;
    second *= 1 + .01 * balance;
    const double gain = std::sqrt(power / (first * first + second * second));
    first *= gain;
    second *= gain;
  }

  template <typename Sample> Sample operator()(Sample a, Sample b) const noexcept {
    return first * a + second * b;
  }
};

} // namespace

double second_formant(double ratio, double at) noexcept {
  return std::min(frequency_limit, at * ratio);
}

void svf_state::run(
    const control_values& settings, cutoff_motion pitch, filter_audio audio, double rate
) noexcept {
  const int type = int(settings.type());
  const double trim = signal::gain(settings.trim());
  const double mix = settings.mix() * .01;
  const bool vowel = type == catalog::vowel_type;

  double damping = damping_for(settings);
  width.set(damping, rate);
  if (vowel) {
    ratio.set(settings.ratio(), rate);
    balance.set(settings.balance(), rate);
  } else {
    ratio = {};
    balance = {};
  }

  double at = pitch.base;
  double normalization = std::sqrt(damping);
  vowel_mix formants(vowel ? settings.balance() : 0);
  state_variable_stage first(prewarp(at), damping);
  auto second =
      vowel ? state_variable_stage(prewarp(second_formant(settings.ratio(), at)), damping)
            : first;

  // the two frequency ramps share a duration. when one peak moves and
  // the other stays put, the opposing ratios cancel throughout the sweep.
  const auto tune = [&](double frequency) {
    const bool moved = at != frequency || width.moving();
    if (moved) {
      at = frequency;
      damping = width.next();
      normalization = std::sqrt(damping);
      first = {prewarp(at), damping};
    }
    if (vowel && (moved || ratio.moving())) {
      second = {prewarp(second_formant(ratio.next(), at)), damping};
    }
    if (balance.moving()) {
      formants = vowel_mix(balance.next());
    }
  };

  const auto step = [&](channel& side, double input) {
    const auto [band, low] = first.advance(input, side.primary);
    const double high = input - damping * band - low;

    double filtered = low;
    switch (type) {
    case 1:
      filtered = band * normalization;
      break;
    case 2:
      filtered = high;
      break;
    case 3:
      filtered = low + high;
      break;
    case 4:
      filtered = first.advance(low, side.other).low;
      break;
    case catalog::vowel_type: {
      const double other = second.advance(input, side.other).band;
      filtered = normalization * formants(band, other);
      break;
    }
    }

    return input + mix * (trim * filtered - input);
  };
  const bool moving = width.moving() || ratio.moving() || balance.moving();
  audio.process(sides, pitch, tune, step, moving);
  for (auto& side : sides) {
    side.primary.clear_tiny();
    side.other.clear_tiny();
  }
}

using complex = std::complex<double>;

complex svf_response(const control_values& settings, double normalized, double at) noexcept {
  const double r = prewarp(normalized) / prewarp(at);
  const double damping = damping_for(settings);
  const auto lowpass = [damping](double w) { return 1. / complex{1 - w * w, w * damping}; };
  const auto bandpass = [&](double w) {
    return complex{0., w * std::sqrt(damping)} * lowpass(w);
  };
  const auto low = lowpass(r);
  switch (int(settings.type())) {
  case 1:
    return bandpass(r);
  case 2:
    return -r * r * low;
  case 3:
    return (1 - r * r) * low;
  case 4:
    return low * low;
  case catalog::vowel_type: {
    const double other = prewarp(normalized) / prewarp(second_formant(settings.ratio(), at));
    return vowel_mix(settings.balance())(bandpass(r), bandpass(other));
  }
  default:
    return low;
  }
}

} // namespace knf::dsp
