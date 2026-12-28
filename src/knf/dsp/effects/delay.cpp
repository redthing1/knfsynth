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

delay::delay(double rate) {
  const auto length = unsigned(std::ceil(rate * .001 * catalog::echo_limit_ms));
  left.history.resize(length);
  right.history.resize(length);
}

void delay::reset() noexcept {
  // ignore expired history instead of clearing two seconds of audio on a solo click.
  head = filled = 0;
  left.samples = right.samples = 0;
  left.level = right.level = 0;
}

void delay::tap::follow(double target, double tone, unsigned head, unsigned filled) noexcept {
  samples += std::clamp((target - samples) * .0007, -.6, .6);
  const auto size = unsigned(history.size());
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

void delay::process(
    const control_values& model,
    double rate,
    double bpm,
    unsigned frames,
    const stereo& send,
    stereo& wet
) noexcept {
  const auto [l, r, feedback] = delay_taps(model, bpm);
  const double left_samples = std::max(1., l * rate);
  const double right_samples = std::max(1., r * rate);
  const double width = model.width() * .01;
  const double tone = 1 - std::exp(-signal::tau * model.tone() / rate);
  const double gain = model.on() ? signal::gain(model.level()) : 0;

  if (!left.samples) {
    left.samples = left_samples;
    right.samples = right_samples;
  }

  const auto length = unsigned(left.history.size());
  for (unsigned i = 0; i < frames; ++i) {
    left.follow(left_samples, tone, head, filled);
    right.follow(right_samples, tone, head, filled);

    const double x = left.level;
    const double y = right.level;
    left.history[head] =
        model.on() ? float(send.left[i] + feedback * (x + width * (y - x))) : 0;
    right.history[head] =
        model.on() ? float(send.right[i] + feedback * (y + width * (x - y))) : 0;
    wet.left[i] = float(x * gain);
    wet.right[i] = float(y * gain);

    filled = std::min(filled + 1, length);
    if (++head == length) {
      head = 0;
    }
  }
}
} // namespace knf::dsp
