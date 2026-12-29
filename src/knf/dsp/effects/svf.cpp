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
  const auto blend = [trim, mix, levels = audio.levels](double input, double filtered) {
    if (levels) {
      levels->sample(input, trim * filtered);
    }
    return input + mix * (trim * filtered - input);
  };

  double damping = damping_for(settings);
  width.set(damping, rate);
  double normalization = std::sqrt(damping);
  double at = pitch.base;
  state_variable_stage first(prewarp(at), damping);

  const auto sweep = [&](double frequency) {
    at = frequency;
    first = {prewarp(at), damping};
  };
  const auto tune = [&](double frequency) {
    const bool moving = width.moving();
    if (!moving && at == frequency) {
      return false;
    }

    if (moving) {
      damping = width.next();
      normalization = std::sqrt(damping);
    }
    sweep(frequency);
    return true;
  };

  if (type == catalog::vowel_type) {
    ratio.set(settings.ratio(), rate);
    balance.set(settings.balance(), rate);
    vowel_mix formants(settings.balance());
    state_variable_stage second(prewarp(second_formant(settings.ratio(), at)), damping);

    // the two frequency ramps share a duration. when one peak moves and
    // the other stays put, the opposing ratios cancel throughout the sweep.
    const auto tune_pair = [&](double frequency) {
      if (tune(frequency) || ratio.moving()) {
        second = {prewarp(second_formant(ratio.next(), at)), damping};
      }
      if (balance.moving()) {
        formants = vowel_mix(balance.next());
      }
    };
    const auto step = [&](channel& side, double input) {
      const double a = first.advance(input, side.primary).band;
      const double b = second.advance(input, side.other).band;
      return blend(input, normalization * formants(a, b));
    };

    const bool moving = width.moving() || ratio.moving() || balance.moving();
    audio.process(sides, pitch, tune_pair, step, moving);
  } else {
    ratio = {};
    balance = {};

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
      }
      return blend(input, filtered);
    };

    if (pitch.connected() || width.moving()) {
      audio.process(sides, pitch, tune, step, width.moving());
    } else if (
        const auto path = pitch.prewarped(audio.sweeps, audio.left.size()); !path.empty()
    ) {
      audio.apply(sides, [&](unsigned i) { first = {path[i], damping}; }, step);
    } else {
      const auto advance = [&](unsigned) {
        if (pitch.advance()) {
          sweep(pitch.base);
        }
      };
      audio.apply(sides, advance, step);
    }
  }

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
