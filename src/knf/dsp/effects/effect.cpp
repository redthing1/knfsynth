#include "knf/dsp/effects/effect.hpp"
#include "knf/dsp/signal.hpp"

#include <utility>

namespace knf::dsp {
double saturate(int type, double x) noexcept {
  switch (type) {
  case 1:
    return signal::sine(x * .23);
  case 2:
    return signal::saturation(x * .85 + .47) - .4381993;
  case 3:
    return std::clamp(x, -.8, .8);
  default:
    return signal::saturation(x);
  }
}

namespace {
void drive(
    double& low, const control_values& settings, double rate, std::span<float> audio
) noexcept {
  const double input = signal::gain(settings.drive());
  const double output = signal::gain(settings.trim());
  const double coefficient = 1 - std::exp(-signal::tau * settings.tone() / rate);
  const double mix = settings.mix() * .01;

  for (auto& sample : audio) {
    const double wet = saturate(int(settings.type()), sample * input);
    low += coefficient * (wet - low);
    sample = float(sample + mix * (low * output - sample));
  }
}

} // namespace

void return_gain::combine(
    const control_values& settings,
    double rate,
    std::span<float> audio,
    std::span<const float> input,
    bool measure
) noexcept {
  const bool add = settings.kind() == module_kind::lane;
  const double target = .01 * (add ? settings.level() : settings.mix());
  // start a new note at its own level. slew live changes over at most 2 ms.
  if (weight < 0) {
    weight = target;
  }
  std::size_t i = 0;
  if (weight != target) {
    const double step = 500. / rate;
    for (; i < audio.size() && weight != target; ++i) {
      weight = std::clamp(target, weight - step, weight + step);
      const double source = add ? input[i] : double(input[i]) - audio[i];
      if (add && measure) {
        const double level = std::abs(source);
        peaks.include(level, level * weight);
      }
      audio[i] = float(audio[i] + weight * source);
    }
  }
  if (add) {
    if (measure) {
      // after the ramp, one peak describes both sides of the fader.
      float peak = 0;
      for (const auto sample : input.subspan(i)) {
        peak = std::max(peak, std::abs(sample));
      }
      peaks.include(peak, peak * weight);
    } else {
      peaks = {};
    }
    if (weight != 0) {
      for (; i < audio.size(); ++i) {
        audio[i] = float(audio[i] + weight * input[i]);
      }
    }
  } else if (weight == 0) {
    return;
  } else if (weight == 1) {
    std::copy(input.begin() + i, input.end(), audio.begin() + i);
  } else {
    for (; i < audio.size(); ++i) {
      audio[i] = float(audio[i] + weight * (double(input[i]) - audio[i]));
    }
  }
}

void effect_channels::prepare(module_kind kind, unsigned count) {
  if (is_filter(kind)) {
    engines.prepare<filter_channel>(count);
  } else if (kind == module_kind::chorus) {
    engines.prepare<chorus_channel>(count);
  } else if (kind == module_kind::body) {
    engines.prepare<resonator_state>(count);
  } else if (kind == module_kind::parallel || kind == module_kind::lane) {
    engines.prepare<return_gain>(count);
  } else {
    engines.prepare<drive_state>(count);
  }
}

void effect_channels::widen(unsigned first) noexcept {
  // only the part path calls this. shared delays always have two channels.
  engines.visit(first, [&](const auto& state) {
    using model = std::remove_cvref_t<decltype(state)>;
    if constexpr (std::is_nothrow_copy_assignable_v<model>) {
      engines.get<model>(first + 1) = state;
    }
  });
}

void effect_channels::change_filter(
    unsigned channel, const effect_channels& prior, module_view previous
) noexcept {
  auto& next = engines.get<filter_channel>(channel);
  const auto& old = prior.engines.get<filter_channel>(channel);
  next.current = {};
  next.fading = filter_change{old.current, previous.values};
}

void effect_channels::process(
    unsigned channel,
    module_view model,
    double key,
    double rate,
    std::span<float> audio,
    std::span<const float> other,
    bool measure
) noexcept {
  engines.visit(
      channel,
      [&](filter_channel& filter) { filter.process(model, key, rate, audio); },
      [&](resonator_state& body) {
        if (model.values.on()) {
          body.run(model, key, rate, audio);
        }
      },
      [&](chorus_channel& chorus) { chorus.run(model.values, channel % 2 != 0, rate, audio); },
      [&](drive_state& shaper) {
        if (model.values.on()) {
          drive(shaper.low, model.values, rate, audio);
        }
      },
      [&](return_gain& blend) { blend.combine(model.values, rate, audio, other, measure); }
  );
}

return_peaks effect_channels::take_return(unsigned channel) noexcept {
  return std::exchange(engines.get<return_gain>(channel).peaks, {});
}

double effect_channels::take_peak(unsigned channel) noexcept {
  return std::exchange(engines.get<filter_channel>(channel).current.peak, 0.);
}

double effect_channels::chorus_phase(unsigned channel) const noexcept {
  return engines.get<chorus_channel>(channel).position();
}

double effect_channels::ringing_decay(unsigned channel) const noexcept {
  return engines.get<resonator_state>(channel).current.decay;
}

} // namespace knf::dsp
