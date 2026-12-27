#include "knf/dsp/effects/effect.hpp"
#include "knf/dsp/signal.hpp"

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

void effect_state::process(
    module_view model, double key, double rate, std::span<float> audio
) noexcept {
  if (!model.values.on) {
    return;
  }

  if (is_filter(model.kind)) {
    filter.run(model.kind, model.values, key, rate, audio);
  } else if (model.kind == module_kind::body) {
    resonator.run(model, key, rate, audio);
  } else if (model.kind == module_kind::drive) {
    drive(low, model.values, rate, audio);
  }
}

} // namespace knf::dsp
