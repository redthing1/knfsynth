#include "knf/dsp/effects/divider.hpp"

namespace knf::dsp {
namespace {

double prewarp(double hz, double rate) noexcept {
  return std::tan(signal::pi * std::min(hz / rate, .48));
}

double first_share(const control_values& m) noexcept {
  return (100. - m.balance()) * .01;
}

// Move all weights together, even when a second edit interrupts a fade.
template <typename T> void approach(T& blend, const T& target, double step) noexcept {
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

} // namespace

std::complex<double> divider::response(
    const control_values& m, double frequency, double rate
) noexcept {
  if (split_mode(unsigned(m.type())) == split_mode::balance) {
    return first_share(m);
  }
  return 1. /
         std::complex{1., std::tan(signal::pi * frequency / rate) / prewarp(m.cut(), rate)};
}

void branch_route::select(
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
    approach(blend, target, signal::switch_step(rate));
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

void branch_route::place(
    const control_values& settings, double rate, unsigned frames, buffers audio
) noexcept {
  const stereo_position target(1, settings.pan(), settings.stereo() * .01);
  if (!placed || audio.size() == 1) {
    // mono history starts at the centre. a later pan should glide out of it.
    image = target;
    placed = true;
  }
  if (audio.size() == 1 || (image == target && image == stereo_position(1, 0))) {
    return;
  }

  auto& left = *audio[0];
  auto& right = *audio[1];
  const double fade = image == target ? 0 : signal::response_step(rate, 3);
  for (unsigned i = 0; i < frames; ++i) {
    if (fade) {
      image.approach(target, fade);
    }
    const auto sample = image.pan({left[i], right[i]});
    left[i] = float(sample.left);
    right[i] = float(sample.right);
  }
}

bool divider::render(
    const control_values& m,
    double key,
    double rate,
    unsigned frames,
    buffers input,
    buffers first,
    buffers second
) noexcept {
  const auto type = split_mode(unsigned(m.type()));
  const double divided = type == split_mode::copy ? 0 : 1;
  const bool entering = !ready || !amount;
  if (!ready) {
    amount = divided;
    ready = true;
  }
  if (!divided && !amount) {
    return false;
  }

  // the default pair fades from copies at 50% to complementary paths
  // at 100%. keep that ramp independent of edits between split modes.
  weights target = blend;
  if (divided) {
    target = {};
    target[unsigned(type) - 1] = type == split_mode::balance ? first_share(m) : 1.;
    // Fully feeding B also gives zero weights. Moving away from B still needs a ramp.
    if (entering) {
      blend = target;
    }
  }

  const auto every = unsigned(m.every() + .5);
  const auto g = prewarp(m.cut(), rate);
  const auto next = g / (1 + g);
  if (!cutoff) {
    cutoff = next;
  }
  const double speed = signal::response_step(rate, 3);
  const double step = 2 * signal::switch_step(rate);
  const auto& [bands, hit, mid, picked, stripe, tuned, share] = blend;
  if (type == split_mode::attack || hit) {
    envelope.transient(m.window(), 64, rate);
  }
  // borrow both outputs until the mode fade is applied. taking the
  // residual last keeps the two returns complementary through edits.
  const bool striped = type == split_mode::stripes || stripe;
  if (striped) {
    const phaser_bank bank(m, rate);
    for (unsigned ch = 0; ch < input.size(); ++ch) {
      std::span<float> work{first[ch]->data(), frames};
      std::copy_n(input[ch]->data(), frames, work.data());
      stripes[ch].run(bank, work);
    }
  }
  const bool playing = type == split_mode::harmonics || tuned;
  if (playing) {
    harmonics.run(harmonic_grid(m, key, rate), input, second, frames);
  }

  for (unsigned i = 0; i < frames; ++i) {
    amount = std::clamp(divided, amount - step, amount + step);
    if (blend != target) {
      approach(blend, target, step);
    }
    const double scale = 1 / (1 + amount);
    const double left = (*input.front())[i], right = (*input.back())[i];
    const double centre = .5 * (left + right);
    const double attack =
        hit ? envelope.fraction(std::max(std::abs(left), std::abs(right))) : 0;
    const double selected = picked ? cycles.step(centre, .5 * (left - right), rate, every) : 0;
    const double fraction = share + hit * attack + picked * selected;
    signal::smooth(cutoff, next, speed);
    for (unsigned ch = 0; ch < input.size(); ++ch) {
      const double x = (*input[ch])[i];
      double a = fraction * x + mid * centre;
      if (stripe) {
        a += stripe * (*first[ch])[i];
      }
      if (tuned) {
        a += tuned * (*second[ch])[i];
      }
      if (bands) {
        // A trapezoidal one-pole and its residual sum to the original
        // waveform, including while the split point is moving.
        const double delta = cutoff * (x - low[ch]);
        a += bands * (low[ch] + delta);
        low[ch] += 2 * delta;
      }
      const double contrast = amount * (2 * a - x);
      (*first[ch])[i] = float(scale * (x + contrast));
      (*second[ch])[i] = float(scale * (x - contrast));
    }
  }
  if (!amount) {
    blend = {};
  }
  if (!hit) {
    envelope = {};
  }
  if (!picked && cycles.active()) {
    cycles = {};
  }
  if (playing && !tuned) {
    harmonics.reset();
  }
  if (striped && !stripe) {
    stripes = {};
  }
  for (auto& z : low) {
    if (!bands || std::abs(z) < 1e-20) {
      z = 0;
    }
  }
  return true;
}

} // namespace knf::dsp
