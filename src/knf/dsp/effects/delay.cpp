#include "knf/dsp/effects/delay.hpp"
#include "knf/dsp/signal.hpp"

namespace knf::dsp {

delay_taps::delay_taps(const control_values& m, double bpm) noexcept {
  // bound each tap independently. an offset can still fit on one side
  // while a slow tempo pushes the other past the prepared history.
  const double ms = signal::time_ms(m, bpm);
  left = .001 * std::min(ms, catalog::echo_limit_ms);
  right = .001 * std::min(ms * (1 + m.spread() * catalog::echo_offset), catalog::echo_limit_ms);
  feedback = m.feedback() * .0095;
  width = m.width() * .01;
}

sample_pair delay_taps::send(sample_pair x) const noexcept {
  const double cross = width * (x.right - x.left);
  return {feedback * (x.left + cross), feedback * (x.right - cross)};
}

// prepare before the device rate is known. only the active span will be
// touched and the read heads never visit unwritten history.
delay::tap::tap()
    : history(
          std::make_unique_for_overwrite<float[]>(
              std::size_t(maximum_rate * .001 * catalog::echo_limit_ms)
          )
      ) {}

void delay::reset() noexcept {
  // ignore expired history instead of clearing two seconds of audio on a solo click.
  head = filled = 0;
  left.samples = right.samples = 0;
  left.next = right.next = left.blend = right.blend = 0;
  left.level = right.level = 0;
  reserve = 0;
  limit = 1;
}

double delay::tap::distance(double target) const noexcept {
  return std::min({target, samples, next ? next : samples});
}

double delay::tap::read(
    double delay, unsigned head, unsigned filled, unsigned size
) const noexcept {
  double position = head + size - delay;
  if (position >= size) {
    position -= size;
  }

  const auto first = unsigned(position);
  const auto second = first + 1 == size ? 0 : first + 1;
  const double a = first < filled ? history[first] : 0;
  const double b = second < filled ? history[second] : 0;
  return a + (position - first) * (b - a);
}

double delay::tap::follow(
    double target, double step, double tone, unsigned head, unsigned filled, unsigned size
) noexcept {
  if (!next) {
    if (step > 0 && target != samples) {
      next = target;
      increment = step;
    } else {
      samples += std::clamp((target - samples) * .0007, -.6, .6);
    }
  }
  double value = read(samples, head, filled, size);
  if (next) {
    // Both heads stay put through the fade, even during a continuous drag.
    // Finish this jump before taking the latest requested time.
    blend = std::min(1., blend + increment);
    value += signal::smoothstep(blend) * (read(next, head, filled, size) - value);
    if (blend == 1) {
      samples = next;
      blend = next = 0;
    }
  }
  level += tone * (value - level);
  return level;
}

double delay::protect(
    sample_pair dry, sample_pair before, sample_pair after, double release
) noexcept {
  // A resonant filter or a hot Drive can add gain on every trip. Keep
  // a small allowance from the fresh input for peaks displaced by phase
  // or stereo processing. The loop itself can only spend what it took in.
  const auto power = [](sample_pair x) { return x.left * x.left + x.right * x.right; };
  reserve *= 1 - .025 * release;
  reserve += power(before) + .125 * power(dry);
  const double demand = power(after);
  signal::smooth(limit, 1, release);
  const double peak = std::max(std::abs(after.left), std::abs(after.right));
  if (peak * limit > 3) {
    limit = 3 / peak;
  }
  if (demand * limit * limit > reserve) {
    limit = std::sqrt(reserve / demand);
  }
  reserve = std::max(0., reserve - demand * limit * limit);
  return limit;
}

void delay::run(
    const control_values& model,
    double rate,
    double bpm,
    stereo_block audio,
    feedback_path* path,
    unsigned outlet
) noexcept {
  const delay_taps taps(model, bpm);
  const double left_samples = std::max(1., taps.left * rate);
  const double right_samples = std::max(1., taps.right * rate);
  const double step = model.type() ? 1 / (.018 * rate) : 0;
  const double tone = 1 - std::exp(-signal::tau * model.tone() / rate);
  const double level = signal::gain(model.level());
  const stereo_levels gain(model.mix(), level);
  const double release = signal::response_step(rate, 120);

  if (!left.samples) {
    left.samples = left_samples;
    right.samples = right_samples;
  }

  const auto length = unsigned(std::ceil(rate * .001 * catalog::echo_limit_ms));
  const auto read = [&](unsigned index) {
    return sample_pair{
        left.follow(left_samples, step, tone, index, filled, length),
        right.follow(right_samples, step, tone, index, filled, length)
    };
  };
  const auto write = [&](unsigned i, sample_pair delayed, sample_pair send) {
    const sample_pair incoming{audio.left[i], audio.right[i]};
    const double protection = path ? protect(incoming, delayed, send, release) : 1;
    auto [a, b] = taps.send(send);
    a *= protection;
    b *= protection;
    left.history[head] = float(incoming.left + a);
    right.history[head] = float(incoming.right + b);
    audio.mix(i, delayed, gain, level);
    if (outlet == 2 && !audio.tap[0].empty()) {
      audio.tap[0][i] = float(a);
      audio.tap[1][i] = float(b);
    }
    filled = std::min(filled + 1, length);
    if (++head == length) {
      head = 0;
    }
  };
  if (!path) {
    for (unsigned i = 0; i < audio.left.size(); ++i) {
      const auto value = read(head);
      write(i, value, value);
    }
    return;
  }

  // Never read ahead into a sample we still need to write. The moving
  // read head stays between its current position and the target.
  stereo send;
  std::array<sample_pair, quantum> delayed;
  for (unsigned start = 0; start < audio.left.size();) {
    const auto distance = std::min(left.distance(left_samples), right.distance(right_samples));
    const auto frames =
        std::min({quantum, unsigned(distance), unsigned(audio.left.size()) - start});
    for (unsigned i = 0; i < frames; ++i) {
      delayed[i] = read((head + i) % length);
      send.left[i] = float(delayed[i].left);
      send.right[i] = float(delayed[i].right);
    }
    path->process(send, start, frames);
    for (unsigned i = 0; i < frames; ++i) {
      write(start + i, delayed[i], {send.left[i], send.right[i]});
    }
    start += frames;
  }
}
} // namespace knf::dsp
