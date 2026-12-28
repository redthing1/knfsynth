#include "knf/dsp/effects/filter.hpp"
#include "knf/dsp/block.hpp"
#include "knf/dsp/effects/ladder.hpp"
#include "knf/dsp/effects/transistor_return.hpp"
#include "knf/dsp/signal.hpp"

namespace knf::dsp {
namespace {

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

void run_registers(
    filter_registers& state, filter_audio audio, cutoff_motion pitch, auto&& tune, auto&& step
) noexcept {
  audio.visit([&](auto channels) {
    for (unsigned i = 0; i < audio.left.size(); ++i) {
      if (pitch.connected()) {
        tune(pitch.tune(pitch.next()));
      }
      for (unsigned ch = 0; ch < channels.size(); ++ch) {
        auto& x = channels[ch][i];
        x = float(step(state.sides[ch], x));
      }
    }
  });
}

void run_svf(
    filter_registers& state,
    const control_values& settings,
    cutoff_motion pitch,
    filter_audio audio
) noexcept {
  const double damping = damping_for(settings);
  const double normalization = std::sqrt(damping);

  const int type = int(settings.type());
  const double trim = signal::gain(settings.trim());
  const double mix = settings.mix() * .01;

  state_variable_stage first(warp(pitch.base), damping);
  auto second =
      type == 5 ? state_variable_stage(warp(pitch.base * formant_ratio), damping) : first;

  const auto tune = [&](double at) {
    first = {warp(at), damping};
    if (type == 5) {
      second = {warp(at * formant_ratio), damping};
    }
  };
  const auto step = [&](filter_registers::channel& side, double input) {
    const auto [band, low] = first.advance(input, side.a, side.b);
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
      filtered = first.advance(low, side.c, side.d).low;
      break;
    case 5: {
      const double upper_band = second.advance(input, side.c, side.d).band;
      filtered = normalization * formants(band, upper_band);
      break;
    }
    }

    return input + mix * (trim * filtered - input);
  };
  run_registers(state, audio, pitch, tune, step);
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
    filter_registers& state,
    double& peak,
    const control_values& settings,
    cutoff_motion pitch,
    filter_audio audio
) noexcept {
  const double feedback = feedback_for(settings);
  double h, loop_gain;
  const auto tune = [&](double at) {
    const double g = warp(at);
    h = g / (1 + g);
    loop_gain = feedback * h * h * h * h;
  };
  tune(pitch.base);

  const double trim = ladder_gain(settings, feedback);
  const double drive = ladder_drive(settings);
  const unsigned tap = ladder_tap(settings);
  const double mix = settings.mix() * .01;

  const auto step = [&](filter_registers::channel& side, double input) {
    auto& [a, b, c, d] = side;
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

    const double wet = tap == 1 ? p2 : tap == 2 ? p3 : p4;
    return input + mix * (trim * wet - input);
  };
  run_registers(state, audio, pitch, tune, step);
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
  const double feedback = feedback_for(settings);
  const double ratio = warp(normalized) / warp(at);
  return ladder_gain(settings, feedback) *
         ladder_transfer(ratio, feedback, ladder_tap(settings));
}

template <class Model> Model& select(auto& circuit) noexcept {
  if (auto* existing = std::get_if<Model>(&circuit)) {
    return *existing;
  }
  return circuit.template emplace<Model>();
}

} // namespace

double cutoff(const control_values& settings, double key, double rate) noexcept {
  const double tracking = std::exp2((key - 60) * settings.key() / 1200);
  return std::clamp(settings.cut() * tracking, 18., rate * frequency_limit);
}

filter_tuning filter_pitches(const control_values& m, double key, double rate) noexcept {
  const double hz = cutoff(m, key, rate);
  if (m.kind() == module_kind::transistor) {
    const transistor_return path(m);
    const double lower = m.feedback() > 0 ? hz * path.ratio : 0;
    return {hz, lower, hz * path.ring(m.feedback())};
  }
  const bool rings = is_ringing_filter(m.kind()) && m.q() > catalog::resonance_onset;
  return {hz, 0, rings ? hz : 0};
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
  } else if (m.kind() == module_kind::transistor) {
    wet = transistor_response(m, x, at);
  } else if (m.kind() == module_kind::edge) {
    wet = edge_response(m, x, at);
  } else if (m.kind() == module_kind::ladder) {
    wet = ladder_response(m, x, at);
  } else {
    wet = signal::gain(m.trim()) * svf_response(m, x, at);
  }
  return 1. + m.mix() * .01 * (wet - 1.);
}

void filter_state::widen() noexcept {
  std::visit([](auto& stage) { stage.sides[1] = stage.sides[0]; }, circuit);
}

void filter_state::run(
    const control_values& settings,
    double key,
    double rate,
    filter_audio audio,
    bool gated,
    std::span<const float> driver
) noexcept {
  const double base = cutoff(settings, key, rate) / rate;
  cutoff_motion frequency(base, rate, settings.fm(), depth, driver, peaks.range);
  if (settings.kind() == module_kind::filter) {
    run_svf(select<filter_registers>(circuit), settings, frequency, audio);
  } else if (settings.kind() == module_kind::sweep) {
    select<sweep_state>(circuit).run(settings, frequency, audio, peaks.input, gated ? 0 : rate);
  } else if (settings.kind() == module_kind::transistor) {
    select<transistor_state>(circuit).run(settings, frequency, audio, peaks, rate, gated);
  } else if (settings.kind() == module_kind::edge) {
    select<edge_state>(circuit).run(settings, frequency, audio, peaks, rate, gated);
  } else {
    run_ladder(select<filter_registers>(circuit), peaks.input, settings, frequency, audio);
  }
}

bool filter_change::apply(
    filter_audio before,
    filter_audio after,
    double key,
    double rate,
    std::span<const float> driver
) noexcept {
  if (settings.on()) {
    old.run(settings, key, rate, before, true, driver);
  }

  const double duration = rate * .006;
  const auto blend = [&](std::span<float> a, std::span<float> b) {
    for (unsigned i = 0; i < a.size(); ++i) {
      const double amount = signal::unit((elapsed + i) / duration);
      const double previous = a[i];
      b[i] = float(previous + (b[i] - previous) * amount);
    }
  };
  blend(before.left, after.left);
  blend(before.right, after.right);
  elapsed += unsigned(before.left.size());
  return elapsed >= duration;
}

void filter_slot::process(
    module_view model,
    double key,
    double rate,
    filter_audio audio,
    bool before_amp,
    std::span<const float> driver
) noexcept {
  sample_block left, right;
  filter_audio before;
  if (fading) {
    const auto copy = [](sample_block& block, std::span<float> source) {
      std::copy(source.begin(), source.end(), block.begin());
      return std::span(block).first(source.size());
    };
    before = {copy(left, audio.left), copy(right, audio.right)};
  }

  current.run(model.values, key, rate, audio, before_amp, driver);
  if (fading && fading->apply(before, audio, key, rate, driver)) {
    fading.reset();
  }
}

} // namespace knf::dsp
