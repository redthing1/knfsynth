#include "knf/dsp/effects/imprint.hpp"

namespace knf::dsp {

double imprint::channel::detect(
    const state_variable_stage& filter, double width, double x
) noexcept {
  const double y = width * filter.advance(x, first).band;
  return width * filter.advance(y, second).band;
}

void imprint::band::sample(sample_pair key, double attack, double release) noexcept {
  const double a = left.detect(filter, width, key.left);
  const double b = right.detect(filter, width, key.right);
  const double energy = .5 * (a * a + b * b);
  power += (energy > power ? attack : release) * (energy - power);
}

void imprint::band::apply(sample_pair& in) noexcept {
  root += delta;
  const bell_gain gain(width, root);
  const state_variable_stage stage(g, gain.damping);
  in.left += gain.band * stage.advance(in.left, left.tone).band;
  in.right += gain.band * stage.advance(in.right, right.tone).band;
}

void imprint::prepare(double rate, double decay) noexcept {
  release = signal::response_step(rate, .5 * decay);
  if (sample_rate == rate) {
    return;
  }
  attack = signal::response_step(rate, 3.5);
  sample_rate = rate;
  // A private control clock keeps the envelope independent of the host
  // buffer size, including short slices inside a delay.
  interval = std::max(1u, unsigned(std::round(rate / 1500)));
  remaining = count = 0;
  for (const auto& point : imprint_bands) {
    if (point.hz > .45 * rate) {
      break;
    }
    auto& b = bands[count++];
    const double angle = signal::tau * point.hz / rate;
    b.g = std::tan(.5 * angle);
    // Keep the spacing on the logarithmic axis under the bilinear transform.
    b.width = .245 * angle / std::sin(angle);
    b.filter = state_variable_stage(b.g, b.width);
  }
}

double imprint::measure() noexcept {
  double peak = 0, sum = 0;
  for (unsigned i = 0; i < count; ++i) {
    const auto power = bands[i].power;
    peak = std::max(peak, power);
    sum += power;
  }
  meter.level = std::sqrt(peak);
  if (peak > 1e-10) {
    // Store the relative colour. Blending in the strongest band keeps a
    // single ringing partial from getting the entire broadband level.
    const double reference = .16 * peak + .84 * sum / count;
    for (unsigned i = 0; i < count; ++i) {
      meter.source[i] = 10 * std::log10(std::max(.001, bands[i].power / reference));
    }
  }
  return peak;
}

void imprint::analyse(std::span<const float> samples, double rate, double decay) noexcept {
  prepare(rate, decay);
  for (auto& b : std::span(bands).first(count)) {
    for (float x : samples) {
      b.sample({x, x}, attack, release);
    }
  }
  measure();
}

void imprint::update(const control_values& m, bool external) noexcept {
  const double peak = measure();
  const double follow = m.motion() * .01;
  const double morph = m.morph() * .01;
  const double detail = m.depth() * .01;
  const double shift = m.shift() / imprint_step;
  imprint_curve shape;
  for (unsigned i = 0; i < shape.size(); ++i) {
    const auto& point = imprint_bands[i];
    const double held = std::lerp(m[point.key], m[point.to], morph);
    shape[i] = std::lerp(held, meter.source[i], follow);
  }
  auto& curve = meter.output;
  // Glide in dB. Averaging linear boosts and cuts would turn a shape
  // that alternates around zero into a boost in every band at once.
  const double slew = mix < 0 ? 1 : signal::response_step(sample_rate / interval, 6);
  for (unsigned i = 0; i < curve.size(); ++i) {
    const double x = std::clamp(double(i) - shift, 0., double(curve.size() - 1));
    const unsigned j = std::min(unsigned(x), unsigned(curve.size()) - 2);
    signal::smooth(curve[i], detail * std::lerp(shape[j], shape[j + 1], x - j), slew);
  }

  // One audio path, with the same bells as EQ. Split out the common gain
  // and compensate adjacent bells for their overlap at third-octave spacing.
  const auto [low, high] = std::minmax_element(curve.begin(), curve.begin() + count);
  const double base = (*low + *high) * .5;
  const auto ramp = [&](double& value, double target) {
    if (mix < 0 || std::abs(target - value) < 1e-10) {
      value = target;
    }
    return (target - value) / interval;
  };
  for (unsigned i = 0; i < count; ++i) {
    const double before = curve[i ? i - 1 : i];
    const double after = curve[std::min(i + 1, count - 1)];
    const double edge = 2 * curve[i] - before - after;
    const double db = .595 * (curve[i] - base) + .245 * edge;
    bands[i].delta = ramp(bands[i].root, signal::gain(.5 * std::clamp(db, -36., 36.)));
  }
  // Only the live part carries the gesture. The saved shape remains
  // playable with its original source stopped or removed.
  const double open = external ? std::sqrt(peak / (peak + .000225)) : 1.;
  level_delta = ramp(level, signal::gain(base) * std::lerp(1., open, follow));
}

void imprint::run(
    const control_values& m,
    double rate,
    stereo_block audio,
    const stereo* sidechain,
    bool listen,
    unsigned offset
) noexcept {
  prepare(rate, m.r());
  const double slew = signal::response_step(rate, 3);
  const double amount = .01 * m.mix();
  const auto active = std::span(bands).first(count);
  for (unsigned i = 0; i < audio.left.size(); ++i) {
    const sample_pair dry{audio.left[i], audio.right[i]};
    const sample_pair key =
        sidechain ? sample_pair{sidechain->left[offset + i], sidechain->right[offset + i]}
                  : dry;
    for (auto& b : active) {
      b.sample(key, attack, release);
    }
    if (!remaining) {
      update(m, sidechain != nullptr);
      remaining = interval;
      if (mix < 0) {
        mix = amount;
      }
    }
    --remaining;
    signal::smooth(mix, amount, slew);
    level += level_delta;
    sample_pair wet{dry.left * level, dry.right * level};
    for (auto& b : active) {
      b.apply(wet);
    }
    audio.left[i] = float(std::lerp(dry.left, wet.left, mix));
    audio.right[i] = float(std::lerp(dry.right, wet.right, mix));
    if (!audio.tap[0].empty()) {
      audio.tap[0][i] = float(listen ? key.left : wet.left);
      audio.tap[1][i] = float(listen ? key.right : wet.right);
    }
  }
  for (auto& b : active) {
    if (b.power < 1e-20) {
      b.power = 0;
    }
    for (auto* side : {&b.left, &b.right}) {
      side->first.clear_tiny();
      side->second.clear_tiny();
      side->tone.clear_tiny();
    }
  }
}

} // namespace knf::dsp
