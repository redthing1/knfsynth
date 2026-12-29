#include "knf/dsp/effects/phaser.hpp"

namespace knf::dsp {

phaser_bank::phaser_bank(const control_values& m, double sample_rate) noexcept
    : count(unsigned(std::clamp(m.notches(), 1., double(limit)))), mix(.01 * m.mix()),
      rate(sample_rate), polarity(1) {
  // The difference at half mix selects the frequencies that the usual
  // sum rejects. The split handles its own dry/wet mix after the join.
  if (m.kind() == module_kind::parallel) {
    count = std::min(count, stripes);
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
    const double tuning = sections[i].tuning, alpha = sections[i].alpha();
    const std::complex<double> z{c + tuning, alpha * s};
    wet *= std::conj(z) / z;
    // Group delays add in series, even at a cancellation in the mix.
    delay += 2 * alpha * (1 + c * tuning) / std::norm(z);
  }
  return {1. + mix * (wet - 1.), delay * 1000 / rate};
}

// Locate the alternating nulls and peaks between graph samples. Phase is
// monotone even when many narrow notches occupy a single screen pixel.
void phaser_bank::crossings(std::span<double> frequencies) const noexcept {
  // Start each search at the previous crossing. The slope is half the
  // group delay in samples. Bracket steep turns if a step jumps past one.
  double w = 0;
  unsigned turn = 0;
  for (double& hz : frequencies) {
    const double target = .5 * signal::pi * (++turn);
    double lo = w, hi = signal::pi;
    for (unsigned step = 0; step < 40; ++step) {
      const double c = std::cos(w), s = std::sin(w);
      double angle = 0, slope = 0;
      for (auto k : std::span(sections).first(count)) {
        const double a = k.alpha(), x = c + k.tuning, y = a * s;
        angle += std::atan2(y, x);
        slope += a * (1 + c * k.tuning) / (x * x + y * y);
      }
      if (std::abs(target - angle) < 1e-8) {
        break;
      }
      if (angle < target) {
        lo = w;
      } else {
        hi = w;
      }
      const double next = w + (target - angle) / slope;
      w = next > lo && next < hi ? next : .5 * (lo + hi);
    }
    hz = w * rate / signal::tau;
  }
}

void phase_cell::tune(phaser_bank::section settings) noexcept {
  k = settings;
  through = {std::sqrt(1 - k.tuning * k.tuning), std::sqrt(1 - k.focus * k.focus)};
}

double phase_cell::step(double input) noexcept {
  const double out = signal::scatter(input, outer, k.focus, through.focus);
  outer = signal::scatter(outer, inner, k.tuning, through.tuning);
  return out;
}

template <unsigned Capacity>
void phase_chain<Capacity>::run(
    const phaser_bank& target, std::span<float> audio, std::span<float> tap
) noexcept {
  const auto count = std::min(Capacity, target.count);
  // Crossfade between taps on the same chain when the stage count
  // changes. An interrupted fade retains the current blend.
  for (unsigned i = active; i < count; ++i) {
    cells[i] = {};
    cells[i].tune(target.sections[i]);
  }
  if (!active) {
    mix = target.mix;
    cells[count - 1].level = 1;
  }
  active = std::max(active, count);
  const double speed = signal::response_step(target.rate, 3);
  const auto render = [&](unsigned j, double wet) {
    signal::smooth(mix, target.mix, speed);
    audio[j] = float(audio[j] + mix * (target.polarity * wet - audio[j]));
    if (!tap.empty()) {
      tap[j] = float(wet);
    }
  };
  bool steady = active == count && cells[active - 1].level == 1;
  for (unsigned i = 0; steady && i < active; ++i) {
    steady = cells[i].k == target.sections[i];
  }
  for (unsigned j = 0; j < audio.size(); ++j) {
    if (steady) {
      double wet = audio[j];
      for (auto& c : std::span(cells).first(active)) {
        wet = c.step(wet);
      }
      render(j, wet);
      continue;
    }
    double x = audio[j], wet = 0;
    for (unsigned i = 0; i < active; ++i) {
      auto& cell = cells[i];
      if (i < count && cell.k != target.sections[i]) {
        const auto [tuning, focus] = target.sections[i];
        auto k = cell.k;
        signal::smooth(k.tuning, tuning, speed);
        signal::smooth(k.focus, focus, speed);
        cell.tune(k);
      }
      x = cell.step(x);
      signal::smooth(cell.level, i + 1 == count ? 1. : 0., speed);
      wet += cell.level * x;
    }
    render(j, wet);
  }
  while (active > count && !cells[active - 1].level) {
    --active;
  }
  for (unsigned i = 0; i < active; ++i) {
    auto& cell = cells[i];
    if (std::abs(cell.inner) + std::abs(cell.outer) < 1e-30) {
      cell.inner = cell.outer = 0;
    }
  }
}

template class phase_chain<phaser_bank::limit>;
template class phase_chain<phaser_bank::stripes>;

} // namespace knf::dsp
