#include "knf/dsp/effects/comb.hpp"
#include "knf/dsp/effects/effect.hpp"
#include "knf/dsp/signal.hpp"

#include <numbers>

namespace knf::dsp {
namespace {

constexpr double attenuation_60db = 3 * std::numbers::ln10;
constexpr double maximum_seconds = 8;
using tap = delay_tap<comb_line::width>;

void locate(tap& point, double delay) noexcept {
  // even a one-sample tap may only read samples already written.
  point.place(std::max(0., delay - 1));
  ++point.first;
}

// bound the read speed so that a long sweep never reverses a tap.
double travel(double distance, double amount) noexcept {
  return distance * amount > .45 ? .45 / distance : amount;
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

comb_tuning::comb_tuning(const control_values& m, double key, double rate) noexcept {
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

  if (current.loop != target.loop) {
    signal::smooth(current.loop, target.loop, amount);
    locate(loop, current.loop);
  }
  signal::smooth(current.pole, target.pole, amount);
}

void comb_filter::follow(const comb_tuning& target, double amount) noexcept {
  path.follow(current, target, amount);
  if (current.spacing != target.spacing) {
    const double distance = std::abs(current.spacing - target.spacing);
    signal::smooth(current.spacing, target.spacing, travel(distance, amount));
    locate(early, current.spacing);
  }

  signal::smooth(current.tap, target.tap, amount);
  signal::smooth(current.mix, target.mix, amount);
}

void comb_path::memory::settle() noexcept {
  const auto zero = [](double& value) {
    if (std::abs(value) < 1e-60) {
      value = 0;
    }
  };
  zero(low);
  std::for_each(power.begin(), power.end(), zero);
}

comb_filter::comb_filter(const comb_tuning& t) noexcept : current(t) {
  path.set(t);
  locate(early, t.spacing);
}

comb_sample comb_filter::process(
    memory& side, comb_line& line, unsigned channel, double input, unsigned
) const noexcept {
  const auto tape = line.channel(channel);
  const auto [delayed, feedback] = path.read(current, side[0], tape);
  const double wave = input + feedback;
  const double copy = current.loop == current.spacing ? delayed : early.read(tape);
  tape.write(wave);
  return {(wave + current.tap * copy) / (1 + std::abs(current.tap))};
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
  const auto feedback = 1. - path.response(current, angle, z).second;
  const auto wet = forward / ((1 + std::abs(current.tap)) * feedback);
  return 1. + current.mix * (wet - 1.);
}

void comb_state::run(
    const control_values& m, double key, double rate, const effect_block& block
) noexcept {
  const auto& t = render(comb_tuning(m, key, rate), rate, block);
  tail_ms = t.decay_ms(rate);
}

} // namespace knf::dsp
