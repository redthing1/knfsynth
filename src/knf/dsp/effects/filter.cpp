#include "knf/dsp/effects/filter.hpp"
#include "knf/dsp/block.hpp"
#include "knf/dsp/effects/phase_match.hpp"
#include "knf/dsp/effects/state_variable.hpp"
#include "knf/dsp/effects/transistor_return.hpp"
#include "knf/dsp/signal.hpp"

namespace knf::dsp {
namespace {

double damping_for(const control_values& settings) noexcept {
  const double resonance = settings.q() * .01;
  return 1 / (.51 + 12 * (resonance * resonance));
}

double second_formant(const control_values& m, double at) noexcept {
  return std::min(frequency_limit, at * m.ratio());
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

  const bool vowel = type == catalog::vowel_type;
  const vowel_mix formants(vowel ? settings.balance() : 0);
  state_variable_stage first(prewarp(pitch.base), damping);
  auto second =
      vowel ? state_variable_stage(prewarp(second_formant(settings, pitch.base)), damping)
            : first;

  const auto tune = [&](double at) {
    first = {prewarp(at), damping};
    if (vowel) {
      second = {prewarp(second_formant(settings, at)), damping};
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
    case catalog::vowel_type: {
      const double other = second.advance(input, side.c, side.d).band;
      filtered = normalization * formants(band, other);
      break;
    }
    }

    return input + mix * (trim * filtered - input);
  };
  audio.process(state.sides, pitch, tune, step);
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
    const double other = prewarp(normalized) / prewarp(second_formant(settings, at));
    return vowel_mix(settings.balance())(bandpass(r), bandpass(other));
  }
  default:
    return low;
  }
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
  if (m.kind() == module_kind::filter && m.type() == catalog::vowel_type) {
    return {hz, rate * second_formant(m, hz / rate)};
  }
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
    const control_values& m, double frequency, double key, double rate, cutoff_range played
) noexcept {
  if (!m.on() || m.mix() == 0) {
    return 1.;
  }
  const double at = cutoff(m, key, rate) / rate;
  const double x = frequency / rate;
  std::complex<double> wet;
  if (m.kind() == module_kind::sweep) {
    wet = sweep_response(m, x, at);
  } else if (m.kind() == module_kind::transistor) {
    wet = transistor_response(m, x, at);
  } else if (m.kind() == module_kind::diode) {
    wet = diode_response(m, x, at);
  } else if (m.kind() == module_kind::edge) {
    wet = edge_response(m, x, at);
  } else if (m.kind() == module_kind::rise) {
    wet = rise_response(m, x, played.damping ? played.high : at, played.damping);
  } else if (m.kind() == module_kind::ladder) {
    wet = ladder_response(m, x, at);
  } else {
    wet = signal::gain(m.trim()) * svf_response(m, x, at);
  }
  if (m.mix() == 100) {
    return wet;
  }
  const auto dry = needs_alignment(m) ? oversampler_4x::reference(x) : 1.;
  return dry + m.mix() * .01 * (wet - dry);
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
  // rise measures the corner inside the circuit, after the input has moved it.
  auto* range = settings.kind() == module_kind::rise ? nullptr : &peaks.range;
  cutoff_motion frequency(base, rate, settings.fm(), tuning, driver, range);
  if (settings.kind() == module_kind::filter) {
    run_svf(select<filter_registers>(circuit), settings, frequency, audio);
  } else if (settings.kind() == module_kind::sweep) {
    select<sweep_state>(circuit).run(settings, frequency, audio, peaks.input, rate, gated);
  } else if (settings.kind() == module_kind::transistor) {
    select<transistor_state>(circuit).run(settings, frequency, audio, peaks, rate, gated);
  } else if (settings.kind() == module_kind::diode) {
    select<diode_state>(circuit).run(settings, frequency, audio, peaks, rate, gated);
  } else if (settings.kind() == module_kind::edge) {
    select<edge_state>(circuit).run(settings, frequency, audio, peaks, rate, gated);
  } else if (settings.kind() == module_kind::rise) {
    select<rise_state>(circuit).run(settings, frequency, audio, peaks.range, rate, gated);
  } else {
    select<ladder_state>(circuit).run(settings, frequency, audio, peaks.input);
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

  const double duration = rate * filter_exchange_seconds;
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
