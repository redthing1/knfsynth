#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/spectrum.hpp"
#include "knf/dsp/sources/table.hpp"

namespace knf::dsp {
namespace {
using signal::fraction;
using signal::sine;

double blep(double phase, double step) noexcept {
  if (phase < step) {
    const double u = phase / step;
    return u + u - u * u - 1;
  }
  if (phase > 1 - step) {
    const double u = (phase - 1) / step;
    return u * u + u + u + 1;
  }
  return 0;
}

void classic(const control_values& m, auto render) noexcept {
  const double skew = .035 + .0093 * m.skew();
  const auto shape = [skew](double phase) {
    return phase < skew ? .5 * phase / skew : 1 - .5 * (1 - phase) / (1 - skew);
  };

  switch (int(m.shape())) {
  case 0:
    return render([&](double p, double) { return sine(shape(p)); });
  case 1:
    return render([&](double p, double) { return 1 - 4 * std::abs(shape(p) - .5); });
  case 3:
    return render([&](double p, double step) {
      const double square = p < skew ? 1 : -1;
      return square + blep(p, step) - blep(fraction(p - skew), step);
    });
  case 4:
    return render([&](double p, double) {
      return sine(p + .235 * m.skew() * .01 * sine(3 * p));
    });
  default:
    return render([&](double p, double step) { return 2 * shape(p) - 1 - blep(p, step); });
  }
}

struct pulse_shape {
  double bend, scale, edge, detail, core;

  explicit pulse_shape(const control_values& m) noexcept
      : bend(.55 + m.bend() * .043), scale(1 - std::exp2(-bend)), edge(m.bite() * .013),
        detail(m.detail() * .01), core(m.core() * .01) {}

  double operator()(double phase, double density) const noexcept {
    const double half = fraction(phase * 2);
    const double polarity = phase < .5 ? 1 : -1;
    const double swept = (1 - std::exp2(-bend * half)) / scale;
    const double p = swept * density;

    const double burst = sine(half * .5) * (.46 + .54 * (1 - half));
    const double rough =
        sine(2 * p + .07) * .38 + sine(3 * p - .1) * .19 + polarity * sine(p + .22) * .4;
    return core * sine(phase) + edge * burst * (sine(p) * .88 + detail * rough);
  }
};

ramp density_ramp(
    const control_values& m, const render_slice& slice, double& current
) noexcept {
  const double age = std::max(0., slice.age_ms - slice.elapsed * 1000. / slice.rate);
  const double motion = m.motion() * slice.duration;
  const double drift = m.drift() * .004 * std::max(0., 1 - age / motion);
  const double target = std::clamp(m.density() * (1 + drift), 1., 24.);
  if (!current) {
    current = target;
  }
  return slice.ramp_to(current, target);
}

struct phase_sample {
  double main, side, ring;

  float mix(double value, double spread, const auto& detuned) const noexcept {
    if (spread > 0) {
      value += spread * .5 * (detuned(side) - value);
    }
    return float(value * ring);
  }
};

// consecutive samples have independent recurrences. advancing a few at a time
// keeps the sum in harmonic order and carries the same phase across the split.
struct partial_sum {
  static constexpr unsigned width = 8;
  using lanes = std::array<double, width>;
  lanes current{}, coefficient{}, previous{};

  void start(unsigned lane, double phase) noexcept {
    current[lane] = sine(phase);
    coefficient[lane] = 2 * sine(phase + .25);
  }

  lanes add(std::span<const double> levels) noexcept {
    lanes value{};
    for (double level : levels) {
      for (unsigned i = 0; i < width; ++i) {
        value[i] += current[i] * level;
        const double next = coefficient[i] * current[i] - previous[i];
        previous[i] = current[i];
        current[i] = next;
      }
    }
    return value;
  }
};

void harmonics(
    const harmonic_state& wave,
    const control_values& m,
    unsigned frames,
    double spread,
    const auto& tick,
    source_output& out
) noexcept {
  const auto count = wave.roll;
  const std::span<const double> levels(wave.levels.data(), count);
  const auto split = std::min(unsigned(m.split()) - 1, count);
  const double top = m.top() * .01;
  const double low = m.low() * .01;

  const auto detuned = [&](double p) { return low * sine(p); };
  for (unsigned start = 0; start < frames; start += partial_sum::width) {
    partial_sum sum;
    std::array<phase_sample, partial_sum::width> samples;
    const unsigned n = std::min(partial_sum::width, frames - start);
    for (unsigned i = 0; i < n; ++i) {
      samples[i] = tick(start + i);
      sum.start(i, samples[i].main);
    }

    const auto lower = sum.add(levels.first(split));
    const auto upper = sum.add(levels.subspan(split));
    for (unsigned i = 0; i < n; ++i) {
      const double value = wave.scale * (lower[i] * low + upper[i] * top);
      out.audio[start + i] = samples[i].mix(value, spread, detuned);
      out.upper[start + i] =
          float(upper[i] * wave.scale * top * (1 - spread * .5) * samples[i].ring);
    }
  }
}
} // namespace

void harmonic_state::update(
    const control_values& m, const harmonic_frames& data, unsigned count
) noexcept {
  // morphing costs one interpolation per partial. Rebuild the endpoints
  // only when the drawing or the spectral balance changes.
  if (shape != data || tilt != m.tilt() || odd != m.odd()) {
    shape = data;
    tilt = m.tilt();
    odd = m.odd();
    morph = -1;

    for (unsigned i = 0; i < base.size(); ++i) {
      const double gain = emphasis(tilt, odd, i);
      base[i] = data[0][i] * gain;
      delta[i] = (data[1][i] * gain - base[i]) * .01;
    }
  }

  if (morph == m.morph() && roll == count) {
    return;
  }

  morph = m.morph();
  roll = count;
  double power = 0;
  for (unsigned i = 0; i < roll; ++i) {
    levels[i] = base[i] + morph * delta[i];
    power += levels[i] * levels[i];
  }
  scale = .92 / std::sqrt(std::max(1., power));
}

bool oscillator_state::advance(double cycles, double sync) noexcept {
  const double next = phase + cycles;
  phase = fraction(next);
  if (sync > 0) {
    phase *= 1 - std::min(sync, 1.);
  }
  return next >= 1 || next < 0;
}

void oscillator_state::render(
    module_view model,
    harmonic_state* wave,
    const render_slice& slice,
    const source_input* input,
    source_output& out,
    ramp shift,
    bool clock_only
) noexcept {
  const auto& [m, drawing] = model;
  const auto kind = m.kind();
  const double ratio = kind == module_kind::osc || kind == module_kind::table ? m.ratio() : 1;
  const double frequency = slice.hz * ratio * std::exp2((m.pitch() + m.cents() * .01) / 12);
  const double step = std::clamp(frequency / slice.rate, 0., .466);
  const double spread = m.width() * .01;
  const double side_rate = step * (1 + spread * .0148);
  const double origin = m.phase() * .01 + shift.start;

  auto tick = [&](unsigned i) {
    const double offset = origin + i * shift.step;
    const auto sample = [main = phase, detuned = side](double shift, double ring) {
      return phase_sample{fraction(main + shift), detuned + shift, ring};
    };
    side = fraction(side + side_rate);

    if (input) {
      out.wrap[i] = advance(step + input->frequency[i], input->sync[i]);
      return sample(input->phase[i] + offset, input->ring[i]);
    }

    out.wrap[i] = advance(step, 0.);
    return sample(offset, 1.);
  };

  if (kind == module_kind::table) {
    const table_scan scan(model, slice, spread ? side_rate : step, position, warp);
    for (unsigned i = 0; i < slice.frames; ++i) {
      const auto sample = tick(i);
      if (!clock_only) {
        const auto detuned = [&](double p) { return scan(fraction(p), i); };
        out.audio[i] = sample.mix(scan(sample.main, i), spread, detuned);
      }
    }
    return;
  }

  if (clock_only) {
    // the centre can rejoin on the next edit. preserve its sub cycle and
    // the pulse density ramp, but skip all waveform and spectrum evaluation.
    if (kind == module_kind::pulse) {
      density_ramp(m, slice, density);
    }
    for (unsigned i = 0; i < slice.frames; ++i) {
      tick(i);
      if (kind == module_kind::osc) {
        sub = fraction(sub + step * .5);
      }
    }
    return;
  }

  if (wave) {
    const auto count = step > 0 ? unsigned(std::min(double(limits::harmonics), .46 / step))
                                : limits::harmonics;
    wave->update(m, drawing_as<harmonic_frames>(drawing), count);
    return harmonics(*wave, m, slice.frames, spread, tick, out);
  }

  auto render = [&](const auto& main, const auto& detuned) {
    for (unsigned i = 0; i < slice.frames; ++i) {
      const auto sample = tick(i);
      out.audio[i] = sample.mix(main(sample.main, i), spread, detuned);
    }
  };

  if (kind == module_kind::pulse) {
    const pulse_shape pulse(m);
    const auto motion = density_ramp(m, slice, density);
    render([&](double p, unsigned i) { return pulse(p, motion(i)); }, sine);
    return;
  }

  classic(m, [&](auto shape) {
    auto tone = [&](double p, unsigned) {
      double value = shape(p, step);
      if (m.sub() > 0) {
        value += (sine(sub) * 1.18 - value * .36) * m.sub() * .01;
      }
      sub = fraction(sub + step * .5);
      return value;
    };
    render(tone, [&](double p) { return shape(fraction(p), side_rate); });
  });
}
} // namespace knf::dsp
