#include "knf/dsp/effects/phaser.hpp"

namespace knf::dsp {

phaser_bank::phaser_bank(const control_values& m, double sample_rate) noexcept
    : count(unsigned(std::clamp(m.notches(), 1., double(limit)))), mix(.01 * m.mix()),
      rate(sample_rate), polarity(1) {
  // The difference at half mix selects the frequencies that the usual
  // sum rejects. The split handles its own dry/wet mix after the join.
  if (m.kind() == module_kind::parallel) {
    mix = .5;
    polarity = -1;
  }
  // Q = 1/2 recovers a pair of identical first-order sections. Increase
  // it to pull the rotation into a narrower range around each frequency.
  const double q = std::exp2(.05 * m.q() - 2);
  for (unsigned i = 0; i < count; ++i) {
    const double at = count == 1 ? 0 : double(i) / (count - 1) - .5;
    const double hz = m.cut() * std::exp2(at * m.spread());
    const double w = signal::tau * std::clamp(hz, 12., rate * .48) / rate;
    const double alpha = std::sin(w) / (2 * q);
    sections[i] = {-std::cos(w), (1 - alpha) / (1 + alpha)};
  }
}

phaser_bank::response phaser_bank::at(double hz) const noexcept {
  const double w = signal::tau * std::min(hz / rate, .5);
  const double c = std::cos(w), s = std::sin(w);
  std::complex<double> wet = polarity;
  double delay = 0;
  for (unsigned i = 0; i < count; ++i) {
    const auto [tuning, focus] = sections[i];
    const double alpha = (1 - focus) / (1 + focus);
    const std::complex<double> z{c + tuning, alpha * s};
    wet *= std::conj(z) / z;
    // Group delays add in series, even at a cancellation in the mix.
    delay += 2 * alpha * (1 + c * tuning) / std::norm(z);
  }
  return {1. + mix * (wet - 1.), delay * 1000 / rate};
}

// Locate the alternating nulls and peaks between graph samples. Phase is
// monotone even when many narrow notches occupy a single screen pixel.
double phaser_bank::crossing(unsigned half_turns) const noexcept {
  double lo = 0, hi = signal::pi;
  for (unsigned step = 0; step < 26; ++step) {
    const double w = .5 * (hi + lo);
    const double c = std::cos(w), s = std::sin(w);
    double angle = 0;
    for (unsigned i = 0; i < count; ++i) {
      const auto [tuning, focus] = sections[i];
      angle += std::atan2((1 - focus) * s, (1 + focus) * (c + tuning));
    }
    if (angle < .5 * signal::pi * half_turns) {
      lo = w;
    } else {
      hi = w;
    }
  }
  return .5 * (lo + hi) * rate / signal::tau;
}

void phaser::cell::tune(phaser_bank::section settings) noexcept {
  k = settings;
  through = {std::sqrt(1 - k.tuning * k.tuning), std::sqrt(1 - k.focus * k.focus)};
}

double phaser::cell::step(double input) noexcept {
  const double out = signal::scatter(input, outer, k.focus, through.focus);
  outer = signal::scatter(outer, inner, k.tuning, through.tuning);
  return out;
}

void phaser::run(
    const phaser_bank& target, std::span<float> audio, std::span<float> tap
) noexcept {
  // Crossfade between taps on the same chain when the stage count
  // changes. An interrupted fade retains the current blend.
  for (unsigned i = active; i < target.count; ++i) {
    cells[i] = {};
    cells[i].tune(target.sections[i]);
  }
  if (!active) {
    mix = target.mix;
    cells[target.count - 1].level = 1;
  }
  active = std::max(active, target.count);
  const double speed = signal::response_step(target.rate, 3);
  for (unsigned j = 0; j < audio.size(); ++j) {
    double x = audio[j], wet = 0;
    for (unsigned i = 0; i < active; ++i) {
      auto& cell = cells[i];
      if (i < target.count && cell.k != target.sections[i]) {
        const auto [tuning, focus] = target.sections[i];
        auto k = cell.k;
        signal::smooth(k.tuning, tuning, speed);
        signal::smooth(k.focus, focus, speed);
        cell.tune(k);
      }
      x = cell.step(x);
      signal::smooth(cell.level, i + 1 == target.count ? 1. : 0., speed);
      wet += cell.level * x;
    }
    signal::smooth(mix, target.mix, speed);
    audio[j] = float(audio[j] + mix * (target.polarity * wet - audio[j]));
    if (!tap.empty()) {
      tap[j] = float(wet);
    }
  }
  while (active > target.count && !cells[active - 1].level) {
    --active;
  }
  for (unsigned i = 0; i < active; ++i) {
    auto& cell = cells[i];
    if (std::abs(cell.inner) + std::abs(cell.outer) < 1e-30) {
      cell.inner = cell.outer = 0;
    }
  }
}

} // namespace knf::dsp
