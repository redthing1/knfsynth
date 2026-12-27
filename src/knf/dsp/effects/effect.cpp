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
  const double input = signal::gain(settings.drive);
  const double output = signal::gain(settings.trim);
  const double coefficient = 1 - std::exp(-signal::tau * settings.tone / rate);
  const double mix = settings.mix * .01;

  for (auto& sample : audio) {
    const double wet = saturate(int(settings.type), sample * input);
    low += coefficient * (wet - low);
    sample = float(sample + mix * (low * output - sample));
  }
}

} // namespace

void effect_channels::prepare(module_kind kind, unsigned count) {
  if (is_filter(kind)) {
    engines.prepare<filter_channel>(count);
  } else if (kind == module_kind::body) {
    engines.prepare<resonator_state>(count);
  } else {
    engines.prepare<drive_state>(count);
  }
}

void effect_channels::change_filter(
    unsigned channel, const effect_channels& prior, module_view previous
) noexcept {
  auto& next = engines.get<filter_channel>(channel);
  const auto& old = prior.engines.get<filter_channel>(channel);
  next.current = {};
  next.fading = filter_change{old.current, previous.values, previous.kind};
}

void effect_channels::process(
    unsigned channel, module_view model, double key, double rate, std::span<float> audio
) noexcept {
  engines.visit(
      channel,
      [&](filter_channel& filter) { filter.process(model, key, rate, audio); },
      [&](resonator_state& body) {
        if (model.values.on) {
          body.run(model, key, rate, audio);
        }
      },
      [&](drive_state& shaper) {
        if (model.values.on) {
          drive(shaper.low, model.values, rate, audio);
        }
      }
  );
}

double effect_channels::take_peak(unsigned channel) noexcept {
  return std::exchange(engines.get<filter_channel>(channel).current.peak, 0.);
}

double effect_channels::ringing_decay(unsigned channel) const noexcept {
  return engines.get<resonator_state>(channel).current.decay;
}

} // namespace knf::dsp
