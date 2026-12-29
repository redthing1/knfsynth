#include "knf/dsp/effects/compressor.hpp"

#include <utility>

namespace knf::dsp {

double compressor::detector::sample(double x, double cut, double average) noexcept {
  if (cut) {
    const double high = (x - low) / (1 + cut);
    low += 2 * cut * high;
    if (std::abs(low) < 1e-30) {
      low = 0;
    }
    x = high;
  } else {
    low = 0;
  }
  power += average * (x * x - power);
  if (power < 1e-20) {
    power = 0;
  }
  return x;
}

double compressor::adapt(double target, double rate) noexcept {
  if (rate != sample_rate) {
    sample_rate = rate;
    double frequency = 500;
    for (auto& step : rates) {
      step = 1 - std::exp(-signal::tau * frequency / rate);
      frequency /= 3;
    }
  }
  // A transient only charges the fast memories. Sustained sounds fill
  // the slower ones too. None of them delay a rising edge.
  double held = target;
  for (unsigned i = 0; i < memory.size(); ++i) {
    signal::smooth(memory[i], target, rates[i]);
    held = std::max(held, memory[i]);
  }
  return held;
}

void compressor::run(
    const control_values& m,
    double rate,
    stereo_block audio,
    const stereo* sidechain,
    bool listen
) noexcept {
  const compression_curve curve(m);
  const double cut = std::tan(signal::pi * m.cut() / rate);
  const double average = 1 - std::exp(-1 / (.0032 * rate));
  const double attack = signal::response_step(rate, m.a());
  const double release = signal::response_step(rate, m.r());
  const double smooth = 1 - std::exp(-signal::tau * 3000 / ((1 + 2 * m.a()) * rate));
  const double amount = .01 * m.mix(), level = signal::gain(m.trim());
  const double slew = signal::switch_step(rate);
  if (mix < 0) {
    mix = amount;
    trim = level;
  }

  for (unsigned i = 0; i < audio.left.size(); ++i) {
    const double l = audio.left[i], r = audio.right[i];
    const double a = left.sample(sidechain ? sidechain->left[i] : l, cut, average);
    const double b = right.sample(sidechain ? sidechain->right[i] : r, cut, average);
    // Link after averaging each side. An off-centre hit controls both
    // channels and opposite polarities never cancel in the detector.
    const double power = std::max(left.power, right.power);
    const double target = power ? curve.reduction(10 * std::log10(power)) : 0;
    const double held = adapt(target, rate);
    const double next = m.type() ? held : target;
    signal::smooth(envelope, next, next > envelope ? attack : release);
    signal::smooth(loss, envelope, smooth);
    const double gain = signal::gain(-loss);
    signal::smooth(mix, amount, slew);
    signal::smooth(trim, level, slew);
    const double wet = gain * trim;
    const double scale = 1 + mix * (wet - 1);
    audio.left[i] = float(l * scale);
    audio.right[i] = float(r * scale);
    if (!audio.tap[0].empty()) {
      audio.tap[0][i] = float(listen ? a : l * wet);
      audio.tap[1][i] = float(listen ? b : r * wet);
    }
    meter.detector = std::max(meter.detector, power);
    meter.reduction = std::max(meter.reduction, loss);
    const double energy = l * l + r * r;
    meter.dry_energy += energy;
    meter.wet_energy += energy * gain * gain;
  }
}

compression_meter compressor::take_meter() noexcept {
  return std::exchange(meter, {});
}

} // namespace knf::dsp
