#include "knf/dsp/effects/resonator.hpp"
#include "knf/dsp/air.hpp"
#include "knf/dsp/signal.hpp"

#include <algorithm>
#include <cmath>

namespace knf::dsp {
namespace {

constexpr double fade = 6.907755;
constexpr double ratios[][limits::modes]{
    {1, 2, 3, 4, 5, 6, 7, 8},
    {1, 1.44, 2.31, 2.99, 4.08, 5.13, 6.2, 7.25},
    {1, 1.594, 2.136, 2.296, 2.653, 2.917, 3.156, 3.501},
    {1, 1.996, 2.714, 3.03, 4.166, 5.43, 6.78, 8.88}
};

// Rotate the pickup, leaving the actual vibration and the exchange
// between two bodies untouched. A dry mode reads y as usual.
struct pickups {
  // Limit the two bodies' temporary weights to 4 KiB on the audio stack.
  static constexpr unsigned span = std::min(16u, quantum);
  std::array<modal_motion, span> a, b;

  void prepare(
      const spectral_air& texture,
      const mode_values& first,
      const mode_values* second,
      mode_values& group,
      const mode_values& target,
      double step,
      unsigned count
  ) noexcept {
    for (unsigned j = 0; j < limits::modes; ++j) {
      if (group[j] == 0 && target[j] == 0) {
        for (unsigned i = 0; i < count; ++i) {
          a[i].x[j] = b[i].x[j] = 1.;
        }
        continue;
      }
      const auto rotate = [&](auto& out, unsigned id, double frequency) {
        auto band = texture.band(id, 0, frequency);
        double mix = group[j];
        for (unsigned i = 0; i < count; ++i) {
          const auto z = band(i, {1, 0});
          out[i].x[j] = 1. + mix * (z.real - 1.);
          out[i].y[j] = mix * z.imag;
          mix = std::clamp(target[j], mix - step, mix + step);
        }
        return mix;
      };
      if (second) {
        rotate(b, j + limits::modes, (*second)[j]);
      }
      group[j] = rotate(a, j, first[j]);
    }
  }
};

} // namespace

modal_strike strike_for(const control_values& m) noexcept {
  return {m.position(), m.mallet() * .01, strike_map(unsigned(m.strike_map()))};
}

double resonance::duration() const noexcept {
  return decay / (1 + loss * decay * .001 / fade);
}

resonator_tuning::resonator_tuning(const control_values& m, double key) noexcept
    : pitch(m.tune() * signal::key_ratio(key, m.key())), stretch(m.stretch()),
      damping(m.damp()), decay(m.decay()), geometry(surface(unsigned(m.mode()))),
      touch(modal_touch::point(m.press() * .01, m.spot() * .01, m.breadth() * .01)) {}

resonator_tuning resonator_tuning::companion(const control_values& m) const noexcept {
  auto other = *this;
  if (m.partner()) {
    other.geometry = surface(unsigned(m.partner()) - 1);
  }
  other.pitch *= std::exp2(m.interval() / 12.);
  other.decay = m.ring_b();
  other.touch = modal_touch::felt(m.felt() * .01);
  return other;
}

resonance resonator_tuning::mode(const mode_shape& shape, unsigned i) const noexcept {
  const double base = ratios[int(geometry)][i] * (1 + stretch * .00012 * i * i);
  const double offset = shape.cents[i];
  const double ratio = offset == 0 ? base : base * std::exp2(offset / 1200);
  const double ring = decay / (1 + i * i * .0045 * damping);
  return {pitch * ratio, ring * shape.lengths[i], touch.rate(geometry, i)};
}

double resonator_state::body::advance(
    double sample, double loss, mode_values* monitor, const modal_motion* weight
) noexcept {
  auto& [x, y] = motion;
  mode_values modes;

  // a monitor write could alias another mode. keep the updates local so
  // they can run in parallel, then sum in the original order.
  for (unsigned i = 0; i < limits::modes; ++i) {
    const double next_x = x[i] * real[i] - y[i] * imaginary[i] + input[i] * sample;
    const double next_y = y[i] * real[i] + x[i] * imaginary[i];
    modes[i] = weight ? next_y * weight->x[i] + next_x * weight->y[i] : next_y;

    // limit energy during sustained excitation without shortening quiet tails.
    const double energy = next_x * next_x + next_y * next_y;
    const double scale = 1 / (1 + energy * loss);
    x[i] = next_x * scale;
    y[i] = next_y * scale;
  }

  double wet = 0;
  for (const double value : modes) {
    wet += value;
  }
  if (monitor) {
    *monitor = modes;
  }
  return wet;
}

double resonator_state::body::tune(
    const resonator_tuning& tuning, const mode_shape& drawing, double rate, bool calibrated
) noexcept {
  joint = {};
  double longest = 0;
  for (unsigned i = 0; i < limits::modes; ++i) {
    const auto mode = tuning.mode(drawing, i);
    const double step = mode.frequency / rate;
    steps[i] = step;
    rolloff[i] = signal::unit((.49 - step) * 16);
    const double exponent = -fade / (.001 * rate * mode.decay);
    if (calibrated) {
      // a tiny radial interpolation error shortens long energy exchanges.
      // settle modes that slide beyond the playable band before they fold.
      const double angle = signal::tau * std::min(.49, step);
      const double settle = 3000 * (1 - rolloff[i]);
      const double radius = std::exp(exponent - (mode.loss + settle) / rate);
      real[i] = radius * std::cos(angle);
      imaginary[i] = radius * std::sin(angle);
      joint.add(i, drawing.levels[i] * rolloff[i], mode.frequency);
    } else {
      const double radius = std::exp(exponent - mode.loss / rate);
      real[i] = radius * signal::sine(step + .25);
      imaginary[i] = radius * signal::sine(step);
    }
    longest = std::max(longest, mode.decay);
  }
  return longest;
}

void resonator_state::body::excite(
    const modal_strike& mallet, surface geometry, const mode_shape& drawing, double rate
) noexcept {
  const double normalization = .123 * (signal::reference_rate / rate);
  for (unsigned i = 0; i < limits::modes; ++i) {
    const double level = drawing.levels[i] * mallet.drive(geometry, i);
    input[i] = level * rolloff[i] * normalization;
  }
}

void resonator_state::retune(
    const settings& target, const mode_shape& drawing, double rate, const modal_strike& tip
) noexcept {
  const bool moved = target != current || drawing != shape || sample_rate != rate;
  if (moved) {
    current = target;
    shape = drawing;
    sample_rate = rate;
    loss = .00018 * (signal::reference_rate / rate);

    // keep the same tuning when disconnecting while B is still ringing.
    tail_ms = a.tune(current.first, shape, rate, current.second.has_value());
    if (current.second) {
      const double tail = b.tune(*current.second, shape, rate, true);
      tail_ms = std::max(tail_ms, tail);
      bridge.connect(a.joint, b.joint, current.coupling, rate);
    }
  }

  // only the input changes when the mallet moves. leave the poles and bridge alone.
  if (moved || tip != mallet) {
    mallet = tip;
    a.excite(mallet, current.first.geometry, shape, rate);
    if (current.second) {
      b.excite(mallet, current.second->geometry, shape, rate);
    }
  }
}

void resonator_state::measure(modal_energy& peaks) const noexcept {
  // measure stored motion at display rate. each side keeps its own
  // energy even when the pickup is listening only to the other one.
  const auto include = [](mode_values& out, const modal_motion& motion) {
    const auto& [x, y] = motion;
    for (unsigned i = 0; i < limits::modes; ++i) {
      out[i] = std::max(out[i], x[i] * x[i] + y[i] * y[i]);
    }
  };
  include(peaks.a, a.motion);
  if (current.second) {
    include(peaks.b, b.motion);
  }
}

void resonator_state::run(
    module_view model,
    double key,
    double rate,
    std::span<float> audio,
    unsigned outlet,
    std::span<float> monitor
) noexcept {
  const auto& m = model.values;
  const bool paired = current.second || m.coupling() || m.aim();
  settings target{{m, key}};
  if (paired) {
    target.second = target.first.companion(m);
    target.coupling = m.coupling();
  }
  retune(target, drawing_as<mode_shape>(model.drawing), rate, strike_for(m));

  const double mix = m.mix() * .01;
  const double strike = m.aim() * .01;
  const double balance = m.pickup() * .01;
  if (pickup < 0) {
    aim = strike;
    pickup = balance;
  }
  const double step = signal::switch_step(rate);
  const bool isolate = outlet && outlet <= last_outlet && monitor.size() >= audio.size();
  // a and b share one monitor. an unexcited second body stays silent.
  mode_values modes{};
  auto* tap_a = isolate && outlet <= limits::modes ? &modes : nullptr;
  auto* tap_b = isolate && outlet > listen_b ? &modes : nullptr;
  const unsigned index = tap_b ? outlet - listen_b : outlet;
  const auto read = [](double x) { return signal::saturation(x * .91); };

  const auto play = [&](unsigned offset, unsigned count, const pickups* colour) {
    for (unsigned j = 0; j < count; ++j) {
      const unsigned i = j + offset;
      auto& sample = audio[i];
      if (aim != strike) {
        aim = std::clamp(strike, aim - step, aim + step);
      }
      const double to_b = aim * sample;
      const double primary =
          a.advance(sample - to_b, loss, tap_a, colour ? &colour->a[j] : nullptr);
      double response = 0;
      if (paired) {
        response = b.advance(to_b, loss, tap_b, colour ? &colour->b[j] : nullptr);
        bridge.exchange(a.joint, a.motion, b.joint, b.motion);
      }

      if (pickup != balance) {
        pickup = std::clamp(balance, pickup - step, pickup + step);
      }
      const double wet = primary + pickup * (response - primary);
      sample = float(sample + mix * (read(wet) - sample));
      if (isolate) {
        const auto tap = outlet == listen_a   ? primary
                         : outlet == listen_b ? response
                                              : modes[index - 1];
        monitor[i] = float(read(tap));
      }
    }
  };

  if (air.mix < 0) {
    air.mix = m.air();
    group = shape.group;
  }
  const unsigned size = unsigned(audio.size());
  for (unsigned i = 0; i < size;) {
    const unsigned block = (air.mix || m.air()) ? pickups::span : quantum;
    unsigned count = std::min(block, size - i);
    ramp amount{air.mix};
    if (air.mix != m.air()) {
      // End the sweep on the same sample even if a host splits the block.
      const auto distance = std::abs(m.air() - air.mix);
      const auto travel = std::max(1u, unsigned(std::round(distance / (100 * step))));
      count = std::min(count, travel);
      amount = ramp::to(air.mix, m.air(), count, travel - count);
    }
    const spectral_air texture(air, amount, m.air_width(), rate, count);
    if (texture.active()) {
      pickups colour;
      colour.prepare(
          texture, a.steps, paired ? &b.steps : nullptr, group, shape.group, step, count
      );
      play(i, count, &colour);
    } else {
      group = shape.group;
      play(i, count, nullptr);
    }
    i += count;
  }
}

} // namespace knf::dsp
