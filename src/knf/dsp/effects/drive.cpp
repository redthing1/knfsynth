#include "knf/dsp/effects/drive.hpp"

namespace knf::dsp {
namespace {

// match the slope of a gaussian-blurred tanh near the origin. the double
// angle identity keeps the bounded approximation within 1.1e-8 of tanh.
double soft(double value, double slope) noexcept {
  const double x = .5 * value / std::sqrt(1 + .5 * slope * slope);
  const auto [n, d] = signal::tanh_fraction(std::clamp(x, -5., 5.));
  return 2 * n * d / (n * n + d * d);
}

double rounded(signal::sample_curve p) noexcept {
  constexpr double ceiling = 1.4125375446227544; // +3 dB
  constexpr double edge = 2 * ceiling;
  // average x * (1 - |x| / (4 * ceiling)) over the same half-step
  // chords as hard clip. curvature changes at zero and both plateaus.
  p.curvature *= .5;
  const auto spill = [](double reach, double gap) {
    if (reach <= gap) {
      return 0.;
    }
    const double area = (reach - gap) * (1 - gap / reach);
    return area * area / 12;
  };
  const double side = p.centre() < 0 ? -1 : 1;
  const double zero = 2 * p.corner(0, spill) - p.corner(-side * edge, spill);
  const double end = p.corner(side * edge, spill);
  if (std::abs(p.centre()) >= edge) {
    return side * (ceiling + (zero - end) / (2 * edge));
  }
  const double square =
      p.value * p.value + p.slope * p.slope / 6 + p.curvature * p.curvature / 18;
  return p.value - side * (square - zero - end) / (2 * edge);
}

double soft_clip(signal::sample_curve p) noexcept {
  return soft(p.value, p.slope);
}

double fold(signal::sample_curve p) noexcept {
  // a half-substep gaussian attenuates a local sinusoid by exp(-z).
  // approximate its reciprocal so steep folds stay bounded.
  constexpr double cycles = .23;
  const double spread = .5 * signal::tau * cycles * p.slope;
  const double z = .5 * spread * spread;
  return signal::sine(cycles * p.value) / (1 + z * (1 + z * (.5 + z / 6)));
}

double asymmetric(signal::sample_curve p) noexcept {
  constexpr double bias = .47;
  return soft(p.value * .85 + bias, p.slope * .85) - soft(bias, 0);
}

double hard_clip(signal::sample_curve p) noexcept {
  // fit each side to the chord from the centre to the half step.
  p.curvature *= .5;
  return p.clamped(-.8, .8);
}

template <auto shape> struct driven {
  double gain;

  double operator()(signal::sample_curve p) const noexcept {
    return shape({gain * p.value, gain * p.slope, gain * p.curvature});
  }
};

// a pair of shelving filters around the shaper. Swapping the pole and zero
// in each shelf restores the balance of any signal that stays linear.
struct emphasis {
  double lower{}, upper{};

  double apply(double x, drive_state::shelves& z, double ratio) const noexcept {
    const auto lowpass = [](double x, double& memory, double k) {
      const double low = (memory + k * x) / (1 + k);
      memory = 2 * low - memory;
      return low;
    };
    const double gain = ratio * ratio;
    x += (1 / gain - 1) * lowpass(x, z.bass, lower * ratio);
    return x + (gain - 1) * (x - lowpass(x, z.treble, upper * ratio));
  }
};

struct drive_curve {
  int type;
  double input, output, mix;
  chebyshev::controls spectrum;
  state_variable_stage dc;

  explicit drive_curve(const control_values& m, double rate = 0) noexcept
      : type(int(m.type())), input(signal::gain(m.drive())), output(signal::gain(m.trim())),
        mix(m.mix() * .01),
        dc(chebyshev::blocker(type == chebyshev_drive ? rate * oversampler_4x::factor : 0)) {
    if (type == chebyshev_drive) {
      spectrum.gain = input;
      spectrum.shape(m);
    }
  }

  // pick once per block so the four phases share an inlined transfer.
  void with_shaper(chebyshev& harmonics, auto process) const noexcept {
    switch (type) {
    case 1:
      return process(driven<fold>{input});
    case 2:
      return process(driven<asymmetric>{input});
    case 3:
      return process(driven<hard_clip>{input});
    case 4:
      return process(driven<rounded>{input});
    case chebyshev_drive:
      return process([&](signal::sample_curve p) { return harmonics.apply(p, dc); });
    default:
      return process(driven<soft_clip>{input});
    }
  }

  double blend(double dry, double shaped) const noexcept {
    return dry + mix * (shaped * output - dry);
  }
};

} // namespace

void drive_transfer(
    const control_values& m, std::span<float> output, double peak, double span
) noexcept {
  if (output.size() < 2) {
    return;
  }

  // the static response has no slew. the tone pole settles to the shaped value.
  const drive_curve curve(m);
  chebyshev harmonics{curve.spectrum};
  if (curve.type == chebyshev_drive) {
    harmonics.reference(peak);
  }

  curve.with_shaper(harmonics, [&](auto wet) {
    for (std::size_t i = 0; i < output.size(); ++i) {
      const double x = span * (2. * i / (output.size() - 1) - 1);
      output[i] = float(curve.blend(x, wet({x, 0, 0})));
    }
  });
}

void drive_state::run(
    const control_values& m, double rate, std::span<float> audio, bool measure
) noexcept {
  if (measure) {
    for (const float value : audio) {
      range.low = std::min(range.low, value);
      range.high = std::max(range.high, value);
    }
  } else {
    range = {};
  }

  if (!m.mix() && converter.dry()) {
    return;
  }

  const drive_curve curve(m, rate);
  const double coefficient = 1 - std::exp(-signal::tau * m.tone() / rate);
  const double step = signal::switch_step(rate);

  const bool harmonic = curve.type == chebyshev_drive;
  const bool was_harmonic = harmonics.current.gain > 0;
  if (harmonic != was_harmonic) {
    harmonics = {curve.spectrum};
  }
  const bool moving = harmonic && curve.spectrum != harmonics.current;

  const double target = m.tilt() ? signal::gain(m.tilt() * .5) : 1;
  if (!tilt) {
    tilt = target;
  }
  const bool colour = tilt != 1 || target != 1;
  emphasis filters;
  if (colour) {
    filters.lower = std::tan(signal::pi * 500 / rate);
    filters.upper = std::tan(signal::pi * std::min(5000 / rate, .45));
  }

  wet_meter levels;
  auto tone = low;

  // one tone history per phase keeps the original host rate pole.
  // mixing before decimation gives both paths the same phase shift.
  curve.with_shaper(harmonics, [&](auto wet) {
    for (auto& sample : audio) {
      double x = sample;
      if (colour) {
        signal::smooth(tilt, target, step);
        x = filters.apply(x, before, tilt);
      }

      if (moving) {
        harmonics.current.approach(curve.spectrum, step);
      }
      const auto points = converter.up(x);
      oversampler_4x::frame frame;
      for (unsigned i = 0; i < frame.size(); ++i) {
        tone[i] += coefficient * (wet(points[i]) - tone[i]);
        frame[i] = curve.blend(points[i].value, tone[i]);
      }
      if (measure) {
        for (unsigned i = 0; i < frame.size(); ++i) {
          levels.sample(points[i].value, tone[i]);
        }
      }
      const auto y = converter.finish(x, frame, curve.mix > 0, step);
      sample = float(colour ? filters.apply(y, after, 1 / tilt) : y);
      if (!curve.mix && converter.dry()) {
        converter.retire();
        tone = {};
        harmonics = {};
        before = after = {};
        tilt = 0;
        break;
      }
    }
  });

  low = tone;
  if (measure) {
    range.levels.include(levels);
  }
  converter.clear_tiny_values();
  for (auto& value : low) {
    clear_tiny(value);
  }
  if (harmonic) {
    for (auto& stage : harmonics.bias) {
      stage.clear_tiny();
    }
  }
  for (auto* z : {&before, &after}) {
    clear_tiny(z->bass);
    clear_tiny(z->treble);
  }
}

} // namespace knf::dsp
