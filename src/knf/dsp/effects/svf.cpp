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

// at 4x the corner stays below .351 radians, where the [5/4] Padé
// approximation of tan is within 1.2e-12.
double converted_prewarp(double at) noexcept {
  const double x = signal::pi / oversampler_4x::factor * at;
  const double t = x * x;
  return x * (945 + t * (t - 105)) / (945 + t * (15 * t - 420));
}

struct filter_shape {
  int type;
  double damping, normalization;
  double ratio;
  vowel_mix formants;
  state_variable_stage first, second;
  filter_mix mix;

  filter_shape(const control_values& settings, double at)
      : type(int(settings.type())), damping(damping_for(settings)),
        normalization(std::sqrt(damping)), ratio(settings.ratio()),
        formants(settings.balance()), first(prewarp(at), damping),
        second(vowel() ? prewarp(second_formant(ratio, at)) : 0, damping),
        mix{signal::gain(settings.trim()), settings.mix() * .01, 1, true} {}

  bool vowel() const noexcept {
    return type == catalog::vowel_type;
  }

  // both formants listen to the same pitch ramp. opposing movement of
  // the ratio and cutoff therefore keeps the second formant stationary.
  bool advance(svf_state& state) noexcept {
    const bool width = state.width.moving();
    const bool pitch = state.ratio.moving();
    if (width) {
      damping = state.width.next();
      normalization = std::sqrt(damping);
    }
    if (pitch) {
      ratio = state.ratio.next();
    }
    if (state.balance.moving()) {
      formants = vowel_mix(state.balance.next());
    }
    return width || pitch;
  }

  template <bool converted = false> void tune(double at) noexcept {
    constexpr auto warp = converted ? converted_prewarp : prewarp;
    first = {warp(at), damping};
    if (vowel()) {
      second = {warp(second_formant(ratio, at)), damping};
    }
  }

  double step(svf_state::memory& side, double input) const noexcept {
    const auto [band, low] = first.advance(input, side.primary);
    const double high = input - damping * band - low;
    switch (type) {
    case 1:
      return band * normalization;
    case 2:
      return high;
    case 3:
      return low + high;
    case 4:
      return first.advance(low, side.other).low;
    case catalog::vowel_type:
      return normalization * formants(band, second.advance(input, side.other).band);
    default:
      return low;
    }
  }

  double direct(svf_state::channel& side, double input, wet_meter* levels) const noexcept {
    const double wet = mix.gain * step(side.direct, input);
    if (levels) {
      levels->sample(input, wet);
    }
    return input + mix.amount * (wet - input);
  }

  void native(svf_state& state, cutoff_motion& pitch, filter_audio audio) noexcept {
    const auto apply = [&](auto& side, double input) {
      return direct(side, input, audio.levels);
    };
    if (vowel() || state.width.moving()) {
      audio.apply(
          state.sides,
          [&](unsigned) {
            const bool moved = pitch.advance();
            if (advance(state) || moved) {
              tune(pitch.base);
            }
          },
          apply
      );
    } else if (
        const auto path = pitch.prewarped(audio.sweeps, audio.left.size()); !path.empty()
    ) {
      audio.apply(state.sides, [&](unsigned i) { first = {path[i], damping}; }, apply);
    } else {
      audio.apply(
          state.sides,
          [&](unsigned) {
            if (pitch.advance()) {
              tune(pitch.base);
            }
          },
          apply
      );
    }
  }

  void modulated(
      svf_state& state, cutoff_motion& pitch, filter_audio audio, double rate
  ) noexcept {
    // the capacitor values share units at either rate. keep both histories
    // until the other paths have crossed the converter.
    const bool driven = pitch.connected();
    auto& fade = state.conversion;
    for (auto& side : state.sides) {
      if (driven && fade.amount == 0) {
        side.driven = side.direct;
      } else if (!driven && fade.amount == 1) {
        side.direct = side.driven;
      }
    }
    if (pitch.detached) {
      state.modulator = {};
    }

    mix.levels = driven ? audio.levels : nullptr;
    audio.visit([&]<std::size_t n>(const std::array<std::span<float>, n>& lanes) {
      using frame = std::array<double, n>;
      const auto solve = [&](const auto& points, std::optional<double> at) {
        tune<true>(at.value_or(pitch.base));
        frame out;
        for (unsigned ch = 0; ch < n; ++ch) {
          out[ch] = step(state.sides[ch].driven, points[ch].value);
        }
        return out;
      };

      for (unsigned i = 0; i < audio.left.size(); ++i) {
        advance(state);
        frame input;
        for (unsigned ch = 0; ch < n; ++ch) {
          input[ch] = lanes[ch][i];
        }

        const double weight = fade.next(driven, rate);
        auto wet = oversample(state, input, pitch, mix, solve);
        if (weight != 1 || !driven) {
          tune(pitch.base);
          for (unsigned ch = 0; ch < n; ++ch) {
            const double plain =
                direct(state.sides[ch], input[ch], driven ? nullptr : audio.levels);
            wet[ch] = plain + weight * (wet[ch] - plain);
          }
        }
        for (unsigned ch = 0; ch < n; ++ch) {
          lanes[ch][i] = float(wet[ch]);
        }
      }
    });
  }
};

} // namespace

double second_formant(double ratio, double at) noexcept {
  return std::min(frequency_limit, at * ratio);
}

void svf_state::run(
    const control_values& settings, cutoff_motion pitch, filter_audio audio, double rate
) noexcept {
  filter_shape shape(settings, pitch.base);
  width.set(shape.damping, rate);
  if (shape.vowel()) {
    ratio.set(shape.ratio, rate);
    balance.set(settings.balance(), rate);
  } else {
    ratio = {};
    balance = {};
  }

  if (!conversion.begin(pitch.connected())) {
    shape.native(*this, pitch, audio);
    for (auto& side : sides) {
      side.direct.clear_tiny();
    }
    return;
  }

  shape.modulated(*this, pitch, audio, rate);
  modulator.clear_tiny_values();
  for (auto& side : sides) {
    side.direct.clear_tiny();
    side.driven.clear_tiny();
    if (conversion.amount == 0) {
      side.oversample = {};
    } else {
      side.oversample.clear_tiny_values();
    }
  }
}

using complex = std::complex<double>;

complex svf_response(
    const control_values& settings, double normalized, double at, bool converted
) noexcept {
  const auto warp = converted ? converted_prewarp : prewarp;
  const auto response = [&](double frequency) -> complex {
    const double tangent = converted ? std::tan(signal::pi * frequency) : prewarp(frequency);
    const double r = tangent / warp(at);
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
      const double other = tangent / warp(second_formant(settings.ratio(), at));
      return vowel_mix(settings.balance())(bandpass(r), bandpass(other));
    }
    default:
      return low;
    }
  };
  return converted ? oversampler_4x::response(normalized, response) : response(normalized);
}

} // namespace knf::dsp
