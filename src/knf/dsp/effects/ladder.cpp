#include "knf/dsp/effects/ladder.hpp"

namespace knf::dsp {
namespace {

double feedback_for(const control_values& settings) noexcept {
  return 3.86 * std::pow(settings.q() * .01, 1.55);
}

struct ladder_tuning {
  double g, h, loop, first_step, second_step, weight;
  unsigned steps;

  ladder_tuning(double cutoff, double feedback) noexcept {
    g = prewarp(cutoff);
    h = g / (1 + g);
    loop = feedback * h * h * h * h;

    // inject the correction at the second pole, retaining both denominators.
    // these two state increments give its transfer a constant numerator h².
    const double r = 1 - g;
    first_step = .5 * h * r * r;
    second_step = h * (2 * h * r - first_step);

    // above unity the correction's nyquist gain g²/4 can feed large
    // discontinuities into the next sample when cutoff moves quickly.
    const double excess = std::max(0., .25 * g * g - 1);
    weight = 1 / (1 + excess * excess);

    // weak instantaneous feedback converges in fewer newton steps.
    steps = loop < 1. / 64 ? 1 : loop < .2 ? 2 : 3;
  }
};

double saturate(double voltage) noexcept {
  return voltage / std::sqrt(1 + voltage * voltage);
}

void set_drive(ladder_state& state, double drive) noexcept {
  if (drive == state.previous_drive) {
    return;
  }

  // keep the three-point window at one drive when the control changes.
  const double ratio = drive / state.previous_drive;
  for (auto& side : state.sides) {
    for (auto* point : {&side.previous, &side.older}) {
      point->voltage *= ratio;
      point->current = saturate(point->voltage);
    }
  }
  state.previous_drive = drive;
}

struct ladder_current {
  double direct, correction;
};

ladder_current excite(
    ladder_state::channel& side, double input, const ladder_tuning& tune, double& peak
) noexcept {
  // the first two trapezoidal poles already weight their inputs 1:2:1.
  // replacing just this numerator adds no delay against a dry path.
  const double prior = 2 * side.previous.voltage + side.older.voltage;
  const double currents = 2 * side.previous.current + side.older.current;
  const double base = 1 + .5 * side.previous.voltage * side.previous.voltage;
  const double plain = 1 - tune.weight;

  double v = input / (1 + tune.loop);
  double limited;
  for (unsigned left = tune.steps;; --left) {
    const double sum = v + prior;
    const double span = v - side.older.voltage;
    // average the squared centre voltage and squared window mean.
    // the slope term limits gain spikes at fast zero crossings.
    const double slew = 5 * span;
    const double gain = 1 / std::sqrt(base + (sum * sum + slew * span) / 32);
    limited = sum * gain - currents;
    if (left == 0) {
      break;
    }

    // solve the instantaneous feedback, including the moving gain.
    const double bend = sum * (sum + slew) / 32;
    double slope = tune.weight * gain * (1 - bend * gain * gain);
    double current = tune.weight * limited;
    if (plain > 0) {
      const double raw = 1 / std::sqrt(1 + v * v);
      current += plain * v * raw;
      slope += plain * raw * raw * raw;
    }
    v += (input - v - tune.loop * current) / (1 + tune.loop * slope);
  }

  peak = std::max(peak, v * v);
  const double direct = saturate(v);
  side.older = side.previous;
  side.previous = {v, direct};
  return {direct, tune.weight * (limited - direct)};
}

} // namespace

void ladder_state::run(
    const control_values& settings,
    cutoff_motion pitch,
    filter_audio audio,
    double& peak,
    double rate
) noexcept {
  double feedback = feedback_for(settings);
  motion.set(settings, feedback, rate);
  const double trim = signal::gain(settings.trim());
  double gain = ladder_gain(trim, feedback, settings.bass());
  ladder_tuning tuning(pitch.base, feedback);
  ladder_output output(settings.poles(), feedback);
  ladder_bass bass;
  bass.set(ladder_bass::gain(feedback, ladder_bass::focus(settings)));
  bass.tune(tuning.g);
  const bool moving = motion.moving();
  const auto tune = [&](double at) {
    if (moving) {
      const auto control = motion.next(trim);
      feedback = control.loop;
      gain = control.gain;
      output = {control.tap, feedback};
      bass.set(control.balance);
    }
    tuning = {at, feedback};
    bass.tune(tuning.g);
  };

  const double drive = ladder_drive(settings);
  const double scale = 1 / drive;
  const double mix = settings.mix() * .01;

  set_drive(*this, drive);
  const auto step = [&](channel& side, double input) {
    auto& [a, b, c, d] = side.poles;
    const double h = tuning.h;
    const double history = (1 - h) * (d + h * (c + h * (b + h * a)));
    const auto current = excite(side, drive * (input - feedback * history), tuning, peak);
    const double correction = scale * current.correction;

    const double p1 = a + h * (scale * current.direct - a);
    const double second = b + h * (p1 - b);
    const double p2 = second + h * h * correction;
    const double p3 = c + h * (p2 - c);
    const double p4 = d + h * (p3 - d);

    a = 2 * p1 - a + tuning.first_step * correction;
    b = 2 * second - b + tuning.second_step * correction;
    c = 2 * p3 - c;
    d = 2 * p4 - d;

    const double wet = bass.apply(output.buffered(p2, p3, p4), side.body);
    if (audio.levels) {
      audio.levels->sample(input, gain * wet);
    }
    return input + mix * (gain * wet - input);
  };
  audio.process(sides, pitch, tune, step, moving);
}

std::complex<double> ladder_response(
    const control_values& settings, double normalized, double at
) noexcept {
  const double feedback = feedback_for(settings);
  const double ratio = prewarp(normalized) / prewarp(at);
  return ladder_gain(settings, feedback) * ladder_bass::response(settings, feedback, ratio) *
         ladder_transfer(ratio, feedback, {settings.poles(), feedback});
}

} // namespace knf::dsp
