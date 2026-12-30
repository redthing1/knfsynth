#include "knf/dsp/effects/delay.hpp"
#include "knf/dsp/signal.hpp"

#include <utility>

namespace knf::dsp {

delay_taps::delay_taps(const control_values& m, double bpm) noexcept {
  // bound each tap independently. an offset can still fit on one side
  // while a slow tempo pushes the other past the prepared history.
  const double ms = signal::time_ms(m, bpm);
  left = .001 * std::min(ms, catalog::echo_limit_ms);
  right = .001 * std::min(ms * (1 + m.spread() * catalog::echo_offset), catalog::echo_limit_ms);
  feedback = m.feedback() * .0095;
  width = m.width() * .01;
  for (unsigned i = 0; i < count; ++i) {
    const auto& tap = catalog::echo_taps[i];
    positions[i] = i == end ? 1 : .01 * m[tap.at];
    const double level = .01 * m[tap.level];
    if (level) {
      levels[i] = stereo_position(level, m[tap.pan]);
    }
  }
}

sample_pair delay_taps::send(sample_pair x) const noexcept {
  const double cross = width * (x.right - x.left);
  return {feedback * (x.left + cross), feedback * (x.right - cross)};
}

// prepare before the device rate is known. only the active span will be
// touched and the read heads never visit unwritten history.
delay::line::line()
    : history(
          std::make_unique_for_overwrite<float[]>(
              std::size_t(maximum_rate * .001 * catalog::echo_limit_ms)
          )
      ) {}

void delay::reset() noexcept {
  // ignore expired history instead of clearing two seconds of audio on a solo click.
  head = filled = 0;
  left.heads = right.heads = {};
  levels = {};
  for (auto& listener : listeners) {
    listener.reset();
  }
  guard = {};
  hold = {};
  meter = {};
}

tap_meter delay::take_meter() noexcept {
  return std::exchange(meter, {});
}

void delay::freeze(bool down) noexcept {
  if (down && !hold.down && filled) {
    // Copy whole samples around the loop. Interpolating a fractional
    // distance on every trip would gradually erase the high end.
    for (auto* channel : {&left, &right}) {
      const auto& head = channel->heads[delay_taps::end];
      channel->loop = unsigned(std::round(head.blend > .5 ? head.next : head.samples));
    }
  }
  hold.down = down && filled;
}

double delay::cursor::distance(double target) const noexcept {
  return std::min({target, samples, next ? next : samples});
}

double delay::line::read(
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

double delay::line::peek(
    unsigned tap, double lead, unsigned head, unsigned filled, unsigned size
) const noexcept {
  const auto& c = heads[tap];
  const auto at = [&](double time) {
    return read(std::max(time - lead, 1.), head, filled, size);
  };
  const double value = at(c.samples);
  return c.next ? std::lerp(value, at(c.next), signal::smoothstep(c.blend)) : value;
}

double delay::line::follow(
    unsigned tap,
    double target,
    double step,
    double tone,
    unsigned head,
    unsigned filled,
    unsigned size
) noexcept {
  auto& [samples, next, blend, increment, level] = heads[tap];
  if (!samples) {
    samples = target;
  }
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

void delay::run(
    const control_values& model,
    double rate,
    double bpm,
    stereo_block audio,
    feedback_path* path,
    unsigned outlet
) noexcept {
  const delay_taps taps(model, bpm);
  const double left_samples = hold.down ? left.loop : std::max(1., taps.left * rate);
  const double right_samples = hold.down ? right.loop : std::max(1., taps.right * rate);
  const double step = model.type() ? 1 / (.018 * rate) : 0;
  const double tone = 1 - std::exp(-signal::tau * model.tone() / rate);
  const double level = signal::gain(model.level());
  const stereo_levels gain(model.mix(), level);
  if (path) {
    guard.tune(rate);
  }

  constexpr auto end = delay_taps::end;
  const double target = model.tap_after();
  if (!filled) {
    after = target;
    levels = taps.levels;
    left.heads[end].samples = left_samples;
    right.heads[end].samples = right_samples;
  }
  const double fade = signal::response_step(rate, 3);
  const double transition = feedback_hold::step(rate);
  std::array<unsigned, end> active;
  unsigned count = 0;
  for (unsigned i = 0; i <= end; ++i) {
    if (i != end) {
      if (!levels[i].audible() && !taps.levels[i].audible()) {
        left.heads[i] = right.heads[i] = {};
        if (listeners[i].active()) {
          listeners[i].reset();
        }
        continue;
      }
      active[count++] = i;
    }
    listeners[i].set(model[catalog::echo_taps[i].tune], rate);
  }

  const auto length = unsigned(std::ceil(rate * .001 * catalog::echo_limit_ms));
  const auto read = [&](unsigned index, unsigned i = delay_taps::end) {
    const double at = taps.positions[i];
    return sample_pair{
        left.follow(i, std::max(1., left_samples * at), step, tone, index, filled, length),
        right.follow(i, std::max(1., right_samples * at), step, tone, index, filled, length)
    };
  };
  // Only the listener changes pitch. Read ahead inside the line so a
  // window can straddle the beat without adding a second delay to it.
  const auto listen = [&](unsigned j, sample_pair sound) {
    auto& voice = listeners[j];
    if (voice.active()) {
      // The processed end of the loop is only available up to this frame.
      const double room = path && target && j == end ? 0 : tap_pitch::lookahead(rate);
      const double lead = std::min(
          {room, left.heads[j].distance(length) - 1, right.heads[j].distance(length) - 1}
      );
      auto early = sound;
      if (lead) {
        early = {
            left.peek(j, lead, head, filled, length), right.peek(j, lead, head, filled, length)
        };
      }
      sound = voice.process(sound, early, lead, rate, lead ? tone : 1, fade);
    }
    const auto value = levels[j].pan(sound);
    meter.hear(j, value);
    return value;
  };
  const auto write = [&](unsigned i, sample_pair delayed, sample_pair send) {
    const sample_pair incoming{audio.left[i], audio.right[i]};
    auto [a, b] = taps.send(path ? guard.process(incoming, delayed, send) : send);
    const double lock = hold.advance(transition);
    if (lock) {
      a = std::lerp(a, left.read(left.loop, head, filled, length), lock);
      b = std::lerp(b, right.read(right.loop, head, filled, length), lock);
    }
    // Read early taps here, after all earlier writes. Even a one-sample tap
    // can use a long feedback block because it never drives that path.
    constexpr auto first = feedback_path::outlet + 1;
    levels[end].approach(taps.levels[end], fade);
    // Move the listener across the inserts, leaving the loop untouched.
    signal::smooth(after, target, fade);
    auto wet = listen(
        end,
        {delayed.left + after * (send.left - delayed.left),
         delayed.right + after * (send.right - delayed.right)}
    );
    sample_pair solo = outlet == first + end ? wet : sample_pair{};
    for (auto j : std::span(active).first(count)) {
      levels[j].approach(taps.levels[j], fade);
      const auto value = listen(j, read(head, j));
      wet.left += value.left;
      wet.right += value.right;
      if (outlet == first + j) {
        solo = value;
      }
    }
    left.history[head] = float((1 - lock) * incoming.left + a);
    right.history[head] = float((1 - lock) * incoming.right + b);
    audio.mix(i, wet, gain, level);
    if (outlet >= feedback_path::outlet && !audio.tap[0].empty()) {
      audio.tap[0][i] = float(outlet == feedback_path::outlet ? a : solo.left * level);
      audio.tap[1][i] = float(outlet == feedback_path::outlet ? b : solo.right * level);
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
    const auto distance = std::min(
        left.heads[end].distance(left_samples), right.heads[end].distance(right_samples)
    );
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
