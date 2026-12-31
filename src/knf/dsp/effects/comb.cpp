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
void move(double& delay, double target, double amount) noexcept {
  const double step = (target - delay) * amount;
  delay += std::clamp(step, -.45, .45);
  if (std::abs(delay - target) < 1e-9) {
    delay = target;
  }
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

  // compensate the low-pass phase at the first resonance. reversing the
  // return puts that resonance one octave lower.
  loop = period;
  if (m.damp() > 0) {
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

comb_filter::comb_filter(const comb_tuning& t) noexcept : limit(t.ring_period()), current(t) {
  locate(loop, t.loop);
  locate(early, t.spacing);
}

void comb_filter::follow(const comb_tuning& target, double amount) noexcept {
  const double period = current.ring_period();
  move(current.period, target.period, amount);
  signal::smooth(current.feedback, target.feedback, amount);
  if (period != current.ring_period()) {
    limit = loop_limiter(current.ring_period());
  }

  if (current.loop != target.loop) {
    move(current.loop, target.loop, amount);
    locate(loop, current.loop);
  }
  if (current.spacing != target.spacing) {
    move(current.spacing, target.spacing, amount);
    locate(early, current.spacing);
  }

  signal::smooth(current.pole, target.pole, amount);
  signal::smooth(current.tap, target.tap, amount);
  signal::smooth(current.mix, target.mix, amount);
}

void comb_filter::memory::settle() noexcept {
  const auto zero = [](double& value) {
    if (std::abs(value) < 1e-60) {
      value = 0;
    }
  };
  zero(low);
  std::for_each(power.begin(), power.end(), zero);
}

double comb_filter::process(memory& state, delay_history tape, double input) const noexcept {
  const double delayed = loop.read(tape);
  state.low += (1 - current.pole) * (delayed - state.low);
  const double wave = input + current.feedback * limit.apply(state.low, state.power);
  const double copy = current.loop == current.spacing ? delayed : early.read(tape);
  tape.write(wave);
  return (wave + current.tap * copy) / (1 + std::abs(current.tap));
}

std::complex<double> comb_filter::response(double cycles) const noexcept {
  const double angle = -signal::tau * cycles;
  const auto z = std::polar(1., angle);
  const auto delayed = [&](const tap& point) {
    return std::polar(1., angle * point.first) * point.response(z).first;
  };
  const auto low = (1 - current.pole) / (1. - current.pole * z);
  const auto forward = 1. + current.tap * delayed(early);
  const auto feedback = 1. - current.feedback * low * delayed(loop);
  const auto wet = forward / ((1 + std::abs(current.tap)) * feedback);
  return 1. + current.mix * (wet - 1.);
}

void comb_state::reset() noexcept {
  line.reset();
  sides = {};
  tail_ms = 0;
}

void comb_state::run(
    const control_values& m, double key, double rate, const effect_block& block
) noexcept {
  const comb_tuning target(m, key, rate);
  if (line.start(rate)) {
    filter.emplace(target);
    sides = {};
  }
  const bool stereo = block.audio.size() > 1;
  if (stereo && line.shared()) {
    sides[1] = sides[0];
  }

  const auto& t = filter->tuning();
  const auto smooth = t == target ? 0. : 1 - std::exp(-1 / (.003 * rate));
  for (unsigned i = 0; i < block.frames; ++i) {
    if (smooth) {
      filter->follow(target, smooth);
    }
    for (unsigned ch = 0; ch < block.audio.size(); ++ch) {
      auto& sample = (*block.audio[ch])[i];
      const double wet = filter->process(sides[ch], line.channel(ch), sample);
      sample = float(sample + t.mix * (wet - sample));
      if (block.probe.outlet) {
        (*block.probe.tap[ch])[i] = float(wet);
      }
    }
    line.advance(stereo);
  }

  for (auto& side : sides) {
    side.settle();
  }
  tail_ms = t.decay_ms(rate);
}

} // namespace knf::dsp
