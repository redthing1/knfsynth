#include "knf/dsp/effects/comb.hpp"
#include "knf/dsp/effects/effect.hpp"
#include "knf/dsp/signal.hpp"

#include <numbers>

namespace knf::dsp {
namespace {

constexpr double attenuation_60db = 3 * std::numbers::ln10;
constexpr double maximum_seconds = 8;
using tap = delay_tap<comb_line::width>;

double stretch_room(double delay) noexcept {
  // each allpass keeps one sample at rest. leave a full interpolation window.
  return std::max(0., delay - comb_dispersion::sections - .5 * comb_line::width);
}

void settle_sample(double& value) noexcept {
  if (std::abs(value) < 1e-60) {
    value = 0;
  }
}

void locate(tap& point, double delay) noexcept {
  // even a one-sample tap may only read samples already written.
  point.place(std::max(0., delay - 1));
  ++point.first;
}

// bound the read speed so that a long sweep never reverses a tap.
double travel(double distance, double amount, double speed = .45) noexcept {
  return distance * amount > speed ? speed / distance : amount;
}

} // namespace

comb_decay::comb_decay(double pitch, double feedback, double damp) noexcept
    : period(1 / pitch) {
  const double limit = std::exp(-attenuation_60db * period / maximum_seconds);
  gain = std::clamp(feedback * .01, -limit, limit);
  const double loss = damp * .01;
  retention = 1 - .25 * loss * loss * loss * loss;
}

double comb_decay::milliseconds() const noexcept {
  if (gain == 0) {
    return 0;
  }
  return -1000 * attenuation_60db * period / std::log(std::abs(gain) * retention);
}

double comb_decay::feedback_for(double ms) const noexcept {
  if (ms <= 0) {
    return 0;
  }
  const double target = std::exp(-1000 * attenuation_60db * period / ms);
  return std::copysign(std::min(100., 100 * target / retention), gain);
}

comb_tuning::comb_tuning(const control_values& m, double key, double rate) noexcept
    : drive(m.feedback() ? m.loop_drive() : 0) {
  period = comb_line::period(m, key, rate);
  const double pitch = rate / period;
  const comb_decay decay(pitch, m);
  feedback = decay.gain;
  double retention = decay.retention;
  if (m.even() && pitch != m.tune()) {
    // keep the same loss per second when a note makes more or fewer trips.
    const double relative_period = m.tune() / pitch;
    feedback = std::copysign(std::pow(std::abs(feedback), relative_period), feedback);
    retention = std::pow(retention, relative_period);
  }

  tap = m.tap() * .01;
  spacing = period / m.ratio();
  mix = m.mix() * .01;

  damp(retention);

  if (m.stretch() > 0) {
    // trade delay for allpass phase at the first resonance.
    const double cycle = ring_period();
    const auto extra = comb_dispersion::extra_phase(cycle, m.stretch() * .01);
    stretch = std::clamp(cycle * extra, 0., stretch_room(loop));
    loop -= stretch;
  }
}

void loop_tuning::damp(double retention) noexcept {
  // compensate the low-pass phase at the first resonance. reversing the
  // return puts that resonance one octave lower.
  loop = period;
  pole = 0;
  if (retention < 1) {
    const double omega = (feedback < 0 ? signal::pi : signal::tau) / period;
    const double lag = std::acos(retention * std::cos(.5 * omega)) - .5 * omega;
    pole = std::sin(lag) / std::sin(omega + lag);
    loop -= lag / omega;
  }
}

double comb_tuning::decay_ms(double rate) const noexcept {
  const double turns = feedback == 0 ? 0 : -attenuation_60db / std::log(std::abs(feedback));
  return 1000 * (period * turns + spacing) / rate;
}

void comb_path::set(const loop_tuning& tuning) noexcept {
  limit = loop_limiter(tuning.ring_period());
  locate(loop, tuning.loop);
}

void comb_path::follow(
    loop_tuning& current, const loop_tuning& target, double amount
) noexcept {
  if (current == target) {
    return;
  }
  const double delay = current.loop;
  advance(current, target, amount);
  if (current.loop != delay) {
    locate(loop, current.loop);
  }
}

double comb_path::advance(
    loop_tuning& current, const loop_tuning& target, double amount
) noexcept {
  // keep loss per trip in step with the delay, even when a pitch
  // jump is too large for the ordinary smoothing time.
  const double distance =
      std::max(std::abs(current.period - target.period), std::abs(current.loop - target.loop));
  amount = travel(distance, amount);
  const double period = current.ring_period();
  signal::smooth(current.period, target.period, amount);
  signal::smooth(current.feedback, target.feedback, amount);
  if (period != current.ring_period()) {
    limit = loop_limiter(current.ring_period());
  }

  signal::smooth(current.loop, target.loop, amount);
  signal::smooth(current.pole, target.pole, amount);
  return amount;
}

void comb_filter::retune() noexcept {
  if (!current.moving() && !current.stretch) {
    scatter = {};
    locate(path.loop, current.loop);
    return;
  }
  const double cycle = current.ring_period();
  const auto [h, k] = signal::sine.quadrature(.5 / cycle);
  scatter = comb_dispersion((current.stretch - current.slew - current.lag) / cycle, 1, h, k);
  locate(path.loop, delay());
}

void comb_filter::bend(const comb_tuning& target, double amount) noexcept {
  if (!scatter.active()) {
    // cross zero as a pure delay, seeding the cascade before moving the tap.
    current.prime = true;
    retune();
    return;
  }

  current.prime = false;
  const double old = current.stretch;
  const double speed = travel(std::abs(target.stretch - old), amount, .2);
  const double step = path.advance(current, target, speed);
  signal::smooth(current.stretch, target.stretch, step);

  // ease the read speed as well as the position on a hard change.
  const double spare = stretch_room(current.loop);
  current.slew += current.stretch - old;
  const double distance = current.slew;
  signal::smooth(current.slew, 0, 4 * amount);
  current.slew = std::max(current.slew, -spare);
  const double change = distance - current.slew;

  // let the moving tap lead the phase by half the group delay.
  // compensate for the read speed so the bend won't pump the loop.
  current.lag += change;
  signal::smooth(current.lag, 0, scatter.follow);
  current.lag = std::max(current.lag, -spare - current.slew);
  motion_gain = current.lag ? std::sqrt(1 + change) : 1.;
  retune();
}

void comb_filter::follow(const comb_tuning& target, double amount) noexcept {
  const loop_tuning& loop = current;
  if (!scatter.active() && !target.stretch) {
    path.follow(current, target, amount);
  } else if (current.moving() || current.stretch != target.stretch || loop != target) {
    bend(target, amount);
  }

  if (current.spacing != target.spacing) {
    const double distance = std::abs(current.spacing - target.spacing);
    signal::smooth(current.spacing, target.spacing, travel(distance, amount));
    locate(early, current.spacing);
  }

  current.drive.follow(target.drive, amount);
  signal::smooth(current.tap, target.tap, amount);
  signal::smooth(current.mix, target.mix, amount);
}

void comb_path::memory::settle() noexcept {
  settle_sample(low);
  std::for_each(power.begin(), power.end(), settle_sample);
}

void comb_filter::channel::settle() noexcept {
  comb_path::memory::settle();
  std::for_each(waves.begin(), waves.end(), settle_sample);
}

comb_filter::comb_filter(const comb_tuning& t) noexcept : current(t) {
  path.set(t);
  if (current.stretch) {
    retune();
  }
  locate(early, t.spacing);
}

comb_sample comb_filter::process(
    memory& side, comb_line& line, unsigned channel, double input, unsigned outlet
) const noexcept {
  const auto tape = line.channel(channel);
  auto& state = side[0];
  const double delayed = path.loop.read(tape);
  double returning = state.saturate(current.drive, tape, delay(), delayed);
  if (scatter.active()) {
    if (current.prime) [[unlikely]] {
      // each stage at zero stretch contains one earlier tap sample.
      auto prior = path.loop;
      for (auto& wave : state.waves) {
        ++prior.first;
        const auto position = delay() + (prior.first - path.loop.first);
        wave = state.saturate(current.drive, tape, position, prior.read(tape));
      }
    }
    returning = scatter.run(returning * motion_gain, state.waves);
  }
  const double wave = input + path.feedback(current, state, returning);
  const double copy =
      !scatter.active() && current.loop == current.spacing ? delayed : early.read(tape);
  tape.write(wave);
  const double wet = (wave + current.tap * copy) / (1 + std::abs(current.tap));
  return {wet, outlet == 2 ? wave : wet};
}

std::pair<comb_path::complex, comb_path::complex> comb_path::response(
    const loop_tuning& t, double angle, complex z
) const noexcept {
  const auto delayed = std::polar(1., angle * loop.first) * loop.response(z).first;
  const auto low = (1 - t.pole) / (1. - t.pole * z);
  return {delayed, t.feedback * low * delayed};
}

std::complex<double> comb_filter::response(double cycles) const noexcept {
  const double angle = -signal::tau * cycles;
  const auto z = std::polar(1., angle);
  const auto delayed = std::polar(1., angle * early.first) * early.response(z).first;
  const auto forward = 1. + current.tap * delayed;
  auto back = path.response(current, angle, z).second;
  if (scatter.active()) {
    back *= std::exp(scatter.log_response(z));
  }
  const auto feedback = 1. - back;
  const auto wet = forward / ((1 + std::abs(current.tap)) * feedback);
  return 1. + current.mix * (wet - 1.);
}

double comb_filter::tooth(unsigned half_turn) const noexcept {
  if (half_turn == 0) {
    return 0;
  }
  if (half_turn >= current.loop) {
    return .5;
  }

  // solve for phase rather than gain. a tap can cancel a perfectly
  // tuned resonance, and the plot needs to visit that dip too.
  const auto& point = path.loop;
  const double delay = current.loop - (scatter.active() ? comb_dispersion::sections : 0);
  const double phase = signal::pi * half_turn;
  double angle = phase / current.period;
  for (unsigned i = 0; i < 9; ++i) {
    const auto z = std::polar(1., -angle);
    const auto pole = current.pole * z;
    const auto [fraction, moment] = point.response(z);
    // unwrap the interpolator around its intended fractional delay.
    const auto error = fraction * std::polar(1., angle * (delay - point.first));
    double residual = angle * delay - phase + std::arg(1. - pole) - std::arg(error);
    if (std::norm(fraction) < 1.e-24) {
      return .5;
    }
    double slope = point.first + (moment / fraction + pole / (1. - pole)).real();
    if (scatter.active()) {
      residual -= scatter.log_response(z).imag();
      slope += scatter.delay(z).real();
    }
    if (slope <= 0) {
      return .5;
    }
    angle = std::clamp(angle - residual / slope, 0., signal::pi);
    if (std::abs(residual) < 1.e-9) {
      break;
    }
  }
  return angle / signal::tau;
}

void comb_state::run(
    const control_values& m, double key, double rate, const effect_block& block
) noexcept {
  const auto& t = render(comb_tuning(m, key, rate), rate, block);
  tail_ms = t.decay_ms(rate);
}

} // namespace knf::dsp
