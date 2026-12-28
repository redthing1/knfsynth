#include "knf/dsp/block.hpp"
#include "knf/dsp/effects/effect.hpp"
#include "knf/dsp/signal.hpp"

namespace knf::dsp {
namespace {

constexpr double frequency_limit = .446;

double warp(double normalized) noexcept {
  return std::tan(signal::pi * std::min(normalized, frequency_limit));
}

double damping_for(const control_values& settings) noexcept {
  const double resonance = settings.q() * .01;
  return 1 / (.51 + 12 * (resonance * resonance));
}

double feedback_for(const control_values& settings) noexcept {
  return 3.86 * std::pow(settings.q() * .01, 1.55);
}

double compensation(const control_values& settings, double feedback) noexcept {
  return signal::gain(settings.trim()) * (1 + feedback * settings.bass() * .01);
}

constexpr double formant_ratio = 1.76;

template <typename Sample> Sample formants(Sample first, Sample second) noexcept {
  return .85 * first + .65 * second;
}

struct state_variable_stage {
  double a, b, c;

  state_variable_stage(double tangent, double damping) {
    a = 1 / (1 + tangent * (tangent + damping));
    b = tangent * a;
    c = tangent * b;
  }

  struct taps {
    double band, low;
  };

  taps advance(double input, double& first, double& second) const noexcept {
    const double delta = input - second;
    const double band = a * first + b * delta;
    const double low = second + b * first + c * delta;

    first = 2 * band - first;
    second = 2 * low - second;
    return {band, low};
  }
};

void run_svf(
    filter_state& state,
    const control_values& settings,
    double frequency,
    std::span<float> audio
) noexcept {
  const double damping = damping_for(settings);
  const double normalization = std::sqrt(damping);

  const int type = int(settings.type());
  const double trim = signal::gain(settings.trim());
  const double mix = settings.mix() * .01;

  const state_variable_stage first(warp(frequency), damping);
  const auto second =
      type == 5 ? state_variable_stage(warp(frequency * formant_ratio), damping) : first;

  for (auto& sample : audio) {
    const double input = sample;
    const auto [band, low] = first.advance(input, state.a, state.b);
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
      filtered = second.advance(low, state.c, state.d).low;
      break;
    case 5: {
      const double upper_band = second.advance(input, state.c, state.d).band;
      filtered = normalization * formants(band, upper_band);
      break;
    }
    }

    sample = float(input + mix * (trim * filtered - input));
  }
}

// solve the instantaneous feedback with a bounded number of newton steps.
double saturate(double input, double feedback, double drive, double& peak) noexcept {
  double value = input / (1 + feedback);
  for (int i = 0; i < 3; ++i) {
    const double x = drive * value;
    const double gain = 1 / std::sqrt(1 + x * x);
    const double error = input - value * (1 + feedback * gain);
    const double slope = 1 + feedback * gain * gain * gain;
    value += error / slope;
  }

  const double x = drive * value;
  peak = std::max(peak, x * x);
  return value / std::sqrt(1 + x * x);
}

void run_ladder(
    filter_state& state,
    const control_values& settings,
    double frequency,
    std::span<float> audio
) noexcept {
  const double g = warp(frequency);
  const double h = g / (1 + g);
  const double feedback = feedback_for(settings);
  const double loop_gain = feedback * h * h * h * h;

  const double trim = compensation(settings, feedback);
  const double drive = .35 * signal::gain(settings.push());
  const double mix = settings.mix() * .01;

  auto& [a, b, c, d, peak, sweep] = state;
  for (auto& sample : audio) {
    const double input = sample;
    const double history = (1 - h) * (d + h * (c + h * (b + h * a)));
    const double driven = saturate(input - feedback * history, loop_gain, drive, peak);

    const double p1 = a + h * (driven - a);
    const double p2 = b + h * (p1 - b);
    const double p3 = c + h * (p2 - c);
    const double p4 = d + h * (p3 - d);

    a = 2 * p1 - a;
    b = 2 * p2 - b;
    c = 2 * p3 - c;
    d = 2 * p4 - d;

    const double wet = settings.poles() == 0 ? p2 : settings.poles() == 1 ? p3 : p4;
    sample = float(input + mix * (trim * wet - input));
  }
}

using complex = std::complex<double>;

complex svf_response(const control_values& settings, double normalized, double at) noexcept {
  const double r = warp(normalized) / warp(at);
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
  case 5:
    return formants(bandpass(r), bandpass(warp(normalized) / warp(at * formant_ratio)));
  default:
    return low;
  }
}

complex ladder_response(const control_values& settings, double normalized, double at) noexcept {
  const auto pole = 1. / complex{1., warp(normalized) / warp(at)};
  const auto second = pole * pole;
  const auto fourth = second * second;
  const auto tap = settings.poles() == 0   ? second
                   : settings.poles() == 1 ? second * pole
                                           : fourth;
  const double feedback = feedback_for(settings);
  return compensation(settings, feedback) * tap / (1. + feedback * fourth);
}

} // namespace

double cutoff(const control_values& settings, double key, double rate) noexcept {
  const double tracking = std::exp2((key - 60) * settings.key() / 1200);
  return std::clamp(settings.cut() * tracking, 18., rate * frequency_limit);
}

// the trace is the small-signal response. drive compression depends on the played level.
std::complex<double> filter_response(
    const control_values& m, double frequency, double key, double rate
) noexcept {
  if (!m.on()) {
    return 1.;
  }
  const double at = cutoff(m, key, rate) / rate;
  const double x = frequency / rate;
  std::complex<double> wet;
  if (m.kind() == module_kind::sweep) {
    wet = sweep_response(m, x, at);
  } else if (m.kind() == module_kind::ladder) {
    wet = ladder_response(m, x, at);
  } else {
    wet = signal::gain(m.trim()) * svf_response(m, x, at);
  }
  return 1. + m.mix() * .01 * (wet - 1.);
}

void filter_state::run(
    const control_values& settings, double key, double rate, std::span<float> audio, bool gated
) noexcept {
  const double frequency = cutoff(settings, key, rate) / rate;
  if (settings.kind() == module_kind::filter) {
    run_svf(*this, settings, frequency, audio);
  } else if (settings.kind() == module_kind::sweep) {
    sweep.run(settings, frequency, audio, peak, gated ? 0 : rate);
  } else {
    run_ladder(*this, settings, frequency, audio);
  }
}

bool filter_change::apply(
    std::span<float> before, std::span<float> after, double key, double rate
) noexcept {
  if (settings.on()) {
    old.run(settings, key, rate, before);
  }

  const double duration = rate * .006;
  for (unsigned i = 0; i < before.size(); ++i) {
    const double amount = signal::unit(elapsed++ / duration);
    const double previous = before[i];
    after[i] = float(previous + (after[i] - previous) * amount);
  }
  return elapsed >= duration;
}

void filter_channel::process(
    module_view model, double key, double rate, std::span<float> audio, bool before_amp
) noexcept {
  sample_block previous;
  if (fading) {
    std::copy(audio.begin(), audio.end(), previous.begin());
  }

  current.run(model.values, key, rate, audio, before_amp);

  if (fading && fading->apply({previous.data(), audio.size()}, audio, key, rate)) {
    fading.reset();
  }
}

} // namespace knf::dsp
