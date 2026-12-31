#include "knf/player/timeline.hpp"

#include <algorithm>
#include <cmath>

namespace knf::player {

double step_grid::index(double position) const noexcept {
  if (!swing) {
    return std::floor(position);
  }
  const double pair = 2 * std::floor(position * .5);
  return position < pair + 1 + delay(1) ? pair : pair + 1;
}

double tempo::period_beats(const control_values& lfo) noexcept {
  return catalog::lfo_beats[unsigned(lfo.division())];
}

double tempo::period(const control_values& lfo) const noexcept {
  return lfo_clock(lfo.clock()) == lfo_clock::beat ? 60 * period_beats(lfo) / bpm
                                                   : 1 / lfo.rate();
}

double beat_span::elapsed(double frames) const noexcept {
  return frames * (step + .5 * (frames - 1) * change);
}

void held_beats::advance(
    const render_time& time, double age_ms, double gate_ms, double stretch
) noexcept {
  const double samples_per_ms = time.rate * .001 * stretch;
  const double middle = time.midpoint() - time.now;
  const double onset = middle - age_ms * samples_per_ms;
  const double gate = onset + gate_ms * samples_per_ms;
  const double first = std::max(0., onset);
  const auto distance = [&](double end) {
    const double last = std::min(end, gate);
    if (last <= first) {
      return 0.;
    }
    return (time.pulse.elapsed(last) - time.pulse.elapsed(first)) / stretch;
  };

  // the host can request several pieces of one control interval. take
  // one reading but only consume the samples actually rendered.
  if (time.now == time.first) {
    sampled = elapsed + distance(middle);
  }
  elapsed += distance(time.frames);
}

bool beat_span::due(double remaining) const noexcept {
  return remaining <= 0 || remaining < .5 * step - tolerance();
}

unsigned beat_span::before(double remaining, unsigned frames) const noexcept {
  const auto reached = [&](unsigned n) {
    const beat_span at{.step = step + n * change};
    return at.due(remaining - elapsed(n));
  };
  if (!reached(frames)) {
    return frames;
  }

  // only search the short interval that actually contains the edge.
  unsigned low = 0;
  while (low < frames) {
    const unsigned middle = low + (frames - low) / 2;
    if (reached(middle)) {
      frames = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}

beat_span project_clock::window(
    frame now, double rate, double local_bpm, std::optional<frame> preview
) const noexcept {
  if (!has_beats(preview.has_value())) {
    const double step = tempo_at(now, local_bpm) / (60 * rate);
    return {preview.value_or(now) * step, step, 0};
  }
  const double slope = tempo_at(now, local_bpm) / (60 * rate);
  // a host can round the clip origin and its note offset independently.
  const double input_rounding = rolling ? .5 * slope : 0.;
  return {beat_at(now, rate), slope, increment / (60 * rate), input_rounding};
}

double project_clock::tempo_at(double sample, double fallback) const noexcept {
  if (!bpm) {
    return fallback;
  }
  const double value = bpm + (sample - anchor) * increment;
  return std::isfinite(value) && value > 0 ? value : fallback;
}

double project_clock::beat_at(double sample, double rate) const noexcept {
  const double n = sample - anchor;
  // sum the tempo at each sample, including a linear ramp between host events.
  return first_beat + n * (bpm + .5 * (n - 1) * increment) / (60 * rate);
}

void project_clock::sync(transport change, frame now, double rate, double local_bpm) noexcept {
  if (change.beat && !std::isfinite(*change.beat)) {
    change.beat.reset();
  }
  rolling = change.playing;
  if (rolling && change.seconds && std::isfinite(*change.seconds)) {
    seconds_offset = *change.seconds - now / rate;
  }
  const bool has_tempo = change.bpm > 0 && std::isfinite(change.bpm);
  if (!change.beat && !has_tempo) {
    bpm = 0;
    return;
  }

  // during stop the host keeps repeating the same position. let live notes
  // continue at the last tempo until the project actually starts moving.
  const double next = has_tempo ? change.bpm : local_bpm;
  const double phase = bpm ? beat_at(now, rate) : now * next / (60 * rate);
  first_beat = change.playing ? change.beat.value_or(phase) : phase;
  anchor = now;
  bpm = next;
  increment = rolling && has_tempo && std::isfinite(change.tempo_increment)
                  ? change.tempo_increment
                  : 0;
}

static double step_position(unsigned position, double swing, double offset) noexcept {
  const double shift = step_grid{swing}.delay(position, offset);
  return std::max(0., position + shift);
}

double tempo::onset(unsigned position, double swing, double offset) const noexcept {
  return seconds(step_position(position, swing, offset));
}

frame timeline::boundary() const noexcept {
  return cursor < count ? std::llround(order[cursor].offset * frames_per_step) : length;
}

// Keep the preview's phase when the project tempo changes. The event order
// is musical, so a tempo ramp never needs to sort the pattern again.
void timeline::follow(double samples) noexcept {
  if (samples == frames_per_step) {
    return;
  }
  frames_per_step = samples;
  const auto duration = std::max<frame>(1, std::llround(samples * steps));
  if (length != duration) {
    const double next = (position + remainder) * duration / length;
    position = std::llround(next);
    remainder = next - position;
    length = duration;
  }
}

void timeline::rebuild(const pattern& seq, double rate, double host_bpm) noexcept {
  steps = seq.grid.steps;
  frames_per_step = 0;
  const auto& base = seq.clock.base;
  follow(rate * tempo{host_bpm > 0 ? host_bpm : base.bpm()}.seconds());
  count = 0;
  for (const auto& event : seq.grid.notes) {
    const auto at = step_position(event.position, base.swing(), event.settings.base.offset());
    order[count++] = {at, &event};
  }

  // break ties in document order without stable_sort's temporary allocation.
  std::sort(order.begin(), order.begin() + count, [](const auto& a, const auto& b) {
    return a.offset == b.offset ? a.event < b.event : a.offset < b.offset;
  });

  cursor = 0;
  while (cursor < count && boundary() < position) {
    ++cursor;
  }
}

void timeline::rewind(bool play) noexcept {
  running = play;
  cursor = 0;
  position = 0;
  remainder = 0;
  current = -1;
}

const step* timeline::next() noexcept {
  if (!running) {
    return nullptr;
  }
  if (position >= length) {
    position = 0;
    remainder = 0;
    cursor = 0;
  }

  current = int(position * steps / length);
  if (cursor < count && boundary() <= position) {
    return order[cursor++].event;
  }
  return nullptr;
}

unsigned timeline::available(unsigned frames) const noexcept {
  if (!running) {
    return frames;
  }

  return unsigned(std::min<frame>(frames, boundary() - position));
}

} // namespace knf::player
