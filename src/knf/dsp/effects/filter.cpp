#include "knf/dsp/effects/filter.hpp"
#include "knf/dsp/block.hpp"
#include "knf/dsp/effects/phase_match.hpp"
#include "knf/dsp/effects/transistor_return.hpp"
#include "knf/dsp/signal.hpp"

namespace knf::dsp {
namespace {

// a separate dry path keeps its resampling phase across a model change.
// carry the same clock through the inline mix. the new circuit starts empty.
void follow_converter(
    const filter_state& previous, oversampler_4x& left, oversampler_4x& right
) noexcept {
  std::visit(
      [&](const auto& old) {
        if constexpr (requires { old.sides[0].oversample; }) {
          left = old.sides[0].oversample;
          right = old.sides[1].oversample;
        }
      },
      previous.circuit
  );
}

template <class Model> Model& select(auto& circuit, const filter_state* previous) noexcept {
  if (auto* existing = std::get_if<Model>(&circuit)) {
    return *existing;
  }
  auto& stage = circuit.template emplace<Model>();
  if constexpr (requires { stage.sides[0].oversample; }) {
    if (previous) {
      follow_converter(*previous, stage.sides[0].oversample, stage.sides[1].oversample);
    }
  }
  return stage;
}

// map the zero of the output numerator through the same frequency warp
// as the circuit.
struct dip_axis {
  double scale, centre;

  dip_axis(const control_values& m, double hz, double rate) noexcept {
    scale = 4 * rate / signal::pi;
    if (m.kind() == module_kind::transistor) {
      centre = transistor_return(m).tuning(hz / rate, m.feedback());
    } else {
      centre = std::tan(hz / scale);
    }
  }

  double frequency(double tap) const noexcept {
    return scale * std::atan(centre / (tap - 2));
  }

  double position(double hz) const noexcept {
    return 2 + signal::unit(centre / std::tan(hz / scale));
  }
};

} // namespace

double cutoff(const control_values& settings, double key, double rate) noexcept {
  const double tracking = signal::key_ratio(key, settings.key());
  return std::clamp(settings.cut() * tracking, 18., rate * frequency_limit);
}

double ladder_tap_at(const control_values& m, double key, double rate, double hz) noexcept {
  const dip_axis axis(m, cutoff(m, key, rate), rate);
  return axis.position(std::clamp(hz, 1., .49999 * rate));
}

filter_tuning filter_pitches(const control_values& m, double key, double rate) noexcept {
  const double hz = cutoff(m, key, rate);
  if (m.kind() == module_kind::filter && m.type() == catalog::vowel_type) {
    return {hz, rate * second_formant(m.ratio(), hz / rate)};
  }
  double dip = 0;
  if (is_ladder(m.kind()) && m.poles() > 2) {
    dip = dip_axis(m, hz, rate).frequency(m.poles());
  }
  if (m.kind() == module_kind::transistor) {
    const transistor_return path(m);
    const double lower = m.feedback() > 0 ? hz * path.ratio : 0;
    return {hz, lower, hz * path.ring(m.feedback()), dip};
  }
  const bool rings = is_ringing_filter(m.kind()) && m.q() > catalog::resonance_onset;
  return {hz, 0, rings ? hz : 0, dip};
}

// the trace is the small-signal response. drive compression depends on the played level.
std::complex<double> filter_response(
    const control_values& m,
    double frequency,
    double key,
    double rate,
    cutoff_range played,
    bool driven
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
    wet = transistor_response(m, x, at, rate);
  } else if (m.kind() == module_kind::cascade) {
    wet = cascade_response(m, x, at);
  } else if (m.kind() == module_kind::diode) {
    wet = diode_response(m, x, at);
  } else if (m.kind() == module_kind::edge) {
    wet = edge_response(m, x, at, rate);
  } else if (m.kind() == module_kind::junction) {
    wet = junction_response(m, x, played.damping ? played.high : at, played.damping);
  } else if (m.kind() == module_kind::rise) {
    wet = rise_response(m, x, played.damping ? played.high : at, played.damping);
  } else if (m.kind() == module_kind::ladder) {
    wet = ladder_response(m, x, at);
  } else {
    wet = signal::gain(m.trim()) * svf_response(m, x, at, uses_converter(m, driven));
  }
  if (m.mix() == 100) {
    return wet;
  }
  const auto dry = needs_alignment(m, driven) ? oversampler_4x::reference(x) : 1.;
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
    std::span<const float> driver,
    const filter_state* previous
) noexcept {
  const double base = cutoff(settings, key, rate) / rate;
  // these circuits measure the corner after the input has moved it.
  const bool measured =
      settings.kind() == module_kind::rise || settings.kind() == module_kind::junction;
  auto* range = measured ? nullptr : &peaks.range;
  if (settings.kind() == module_kind::filter && !uses_converter(settings, !driver.empty())) {
    driver = {};
  }
  cutoff_motion frequency(base, rate, settings.fm(), tuning, driver, range);
  if (settings.kind() == module_kind::filter) {
    select<svf_state>(circuit, previous).run(settings, frequency, audio, rate);
  } else if (settings.kind() == module_kind::sweep) {
    select<sweep_state>(circuit, previous)
        .run(settings, frequency, audio, peaks.input, rate, gated);
  } else if (settings.kind() == module_kind::transistor) {
    select<transistor_state>(circuit, previous)
        .run(settings, frequency, audio, peaks, rate, gated);
  } else if (settings.kind() == module_kind::cascade) {
    select<cascade_state>(circuit, previous)
        .run(settings, frequency, audio, peaks, rate, gated);
  } else if (settings.kind() == module_kind::diode) {
    select<diode_state>(circuit, previous).run(settings, frequency, audio, peaks, rate, gated);
  } else if (settings.kind() == module_kind::edge) {
    select<edge_state>(circuit, previous).run(settings, frequency, audio, peaks, rate, gated);
  } else if (settings.kind() == module_kind::junction) {
    select<junction_state>(circuit, previous)
        .run(settings, frequency, audio, peaks, rate, gated);
  } else if (settings.kind() == module_kind::rise) {
    select<rise_state>(circuit, previous)
        .run(settings, frequency, audio, peaks.range, rate, gated);
  } else {
    select<ladder_state>(circuit, previous).run(settings, frequency, audio, peaks.input, rate);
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

  const bool driven = !driver.empty();
  const bool follow = fading && !fading->elapsed && needs_alignment(fading->settings, driven) &&
                      needs_alignment(model.values, driven);
  current.run(
      model.values, key, rate, audio, before_amp, driver, follow ? &fading->old : nullptr
  );
  if (fading && fading->apply(before, audio, key, rate, driver)) {
    fading.reset();
  }
}

} // namespace knf::dsp
