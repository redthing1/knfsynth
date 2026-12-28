#include "knf/dsp/effects/delay.hpp"
#include "knf/dsp/signal.hpp"

namespace knf::dsp {

delay_taps::delay_taps(const control_values& m, double bpm) noexcept {
  // bound each tap independently. an offset can still fit on one side
  // while a slow tempo pushes the other past the prepared history.
  const double ms = signal::time_ms(m, bpm);
  left = .001 * std::min(ms, catalog::echo_limit_ms);
  right = .001 * std::min(ms * (1 + m.spread() * .006), catalog::echo_limit_ms);
  feedback = m.feedback() * .0095;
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
  left.level = right.level = 0;
}

void delay::tap::follow(
    double target, double tone, unsigned head, unsigned filled, unsigned size
) noexcept {
  samples += std::clamp((target - samples) * .0007, -.6, .6);
  double position = head + size - samples;
  if (position >= size) {
    position -= size;
  }

  const auto first = unsigned(position);
  const auto next = first + 1 == size ? 0 : first + 1;
  const double a = first < filled ? history[first] : 0;
  const double b = next < filled ? history[next] : 0;
  const double value = a + (position - first) * (b - a);
  level += tone * (value - level);
}

void delay::run(
    const control_values& model,
    double rate,
    double bpm,
    std::span<float> first,
    std::span<float> second
) noexcept {
  const auto [l, r, feedback] = delay_taps(model, bpm);
  const double left_samples = std::max(1., l * rate);
  const double right_samples = std::max(1., r * rate);
  const double width = model.width() * .01;
  const double tone = 1 - std::exp(-signal::tau * model.tone() / rate);
  const double blend = model.mix() * .0025;
  const double wet = signal::sine(blend) * signal::gain(model.level());
  const double dry = signal::sine(.25 - blend);

  if (!left.samples) {
    left.samples = left_samples;
    right.samples = right_samples;
  }

  const auto length = unsigned(std::ceil(rate * .001 * catalog::echo_limit_ms));
  for (unsigned i = 0; i < first.size(); ++i) {
    left.follow(left_samples, tone, head, filled, length);
    right.follow(right_samples, tone, head, filled, length);

    const double x = left.level;
    const double y = right.level;
    left.history[head] = float(first[i] + feedback * (x + width * (y - x)));
    right.history[head] = float(second[i] + feedback * (y + width * (x - y)));
    first[i] = float(first[i] * dry + x * wet);
    second[i] = float(second[i] * dry + y * wet);

    filled = std::min(filled + 1, length);
    if (++head == length) {
      head = 0;
    }
  }
}
} // namespace knf::dsp
