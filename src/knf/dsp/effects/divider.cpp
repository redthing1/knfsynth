#include "knf/dsp/effects/divider.hpp"

namespace knf::dsp {
namespace {

double prewarp(double hz, double rate) noexcept {
  return std::tan(signal::pi * std::min(hz / rate, .48));
}

} // namespace

std::complex<double> divider::response(double cut, double frequency, double rate) noexcept {
  return 1. / std::complex{1., std::tan(signal::pi * frequency / rate) / prewarp(cut, rate)};
}

// Move all weights together, even when a second edit interrupts a fade.
void divider::approach(const weights& target, double step) noexcept {
  double remaining = 0;
  for (unsigned k = 0; k < blend.size(); ++k) {
    remaining = std::max(remaining, std::abs(target[k] - blend[k]));
  }
  if (remaining <= step) {
    blend = target;
    return;
  }
  for (unsigned k = 0; k < blend.size(); ++k) {
    blend[k] += (target[k] - blend[k]) * (step / remaining);
  }
}

void divider::select(
    unsigned port,
    double rate,
    unsigned frames,
    buffers output,
    buffers input,
    buffers first,
    buffers second
) noexcept {
  const std::array sources{input, first, second};
  weights target{};
  target[port] = 1;
  if (!ready) {
    blend = target;
    ready = true;
  }
  unsigned i = 0;
  for (; i < frames && blend != target; ++i) {
    approach(target, signal::switch_step(rate));
    for (unsigned ch = 0; ch < input.size(); ++ch) {
      (*output[ch])[i] = float(
          blend[0] * (*input[ch])[i] + blend[1] * (*first[ch])[i] + blend[2] * (*second[ch])[i]
      );
    }
  }
  for (unsigned ch = 0; ch < input.size(); ++ch) {
    std::copy_n(sources[port][ch]->data() + i, frames - i, output[ch]->data() + i);
  }
}

bool divider::render(
    const control_values& m,
    double rate,
    unsigned frames,
    buffers input,
    buffers first,
    buffers second
) noexcept {
  const auto type = unsigned(m.type());
  const weights target{double(type == 1), double(type == 2), double(type == 3)};
  if (!type && blend == target) {
    ready = true;
    return false;
  }
  const auto g = prewarp(m.cut(), rate);
  const auto next = g / (1 + g);
  if (!cutoff) {
    cutoff = next;
  }
  if (!ready) {
    blend = target;
    ready = true;
  }

  const double speed = signal::response_step(rate, 3);
  const double step = 2 * signal::switch_step(rate);
  if (type == 2 || blend[1]) {
    envelope.transient(m.window(), 64, rate);
  }
  for (unsigned i = 0; i < frames; ++i) {
    if (blend != target) {
      approach(target, step);
    }
    const auto [bands, hit, mid] = blend;
    // The default pair moves from two copies at 50% to two complementary
    // paths at 100%. Cancel that fader ramp throughout the switch.
    const double amount = bands + hit + mid;
    const double scale = 1 / (1 + amount);
    const double left = (*input.front())[i], right = (*input.back())[i];
    const double centre = .5 * (left + right);
    const double attack =
        hit ? envelope.fraction(std::max(std::abs(left), std::abs(right))) : 0;
    signal::smooth(cutoff, next, speed);
    for (unsigned ch = 0; ch < input.size(); ++ch) {
      const double x = (*input[ch])[i];
      double a = hit * attack * x + mid * centre;
      if (bands) {
        // A trapezoidal one-pole and its residual sum to the original
        // waveform, including while the split point is moving.
        const double delta = cutoff * (x - low[ch]);
        a += bands * (low[ch] + delta);
        low[ch] += 2 * delta;
      }
      const double contrast = 2 * a - amount * x;
      (*first[ch])[i] = float(scale * (x + contrast));
      (*second[ch])[i] = float(scale * (x - contrast));
    }
  }
  if (!blend[1]) {
    envelope = {};
  }
  for (auto& z : low) {
    if (!blend[0] || std::abs(z) < 1e-20) {
      z = 0;
    }
  }
  return true;
}

} // namespace knf::dsp
