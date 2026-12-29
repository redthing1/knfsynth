#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/source.hpp"

namespace knf::dsp {

void playback_cursor::restart(const render_slice& slice, double speed) noexcept {
  if (std::abs(slice.age_ms - expected) > .1) {
    position = slice.age_ms * speed;
    remainder = 0;
  }
  expected = slice.age_ms + slice.frames * 1000. / slice.rate;
}

double playback_cursor::begin_scan(
    const render_slice& slice, const control_values& m, double speed
) noexcept {
  // only a one-shot follows the part. preserve the pulse of a loop and
  // integrate changes to travel time without seeking to another frame.
  const double per_ms =
      speed / (signal::time_ms(m, slice.bpm) * (m.clock() ? 1. : slice.duration));
  restart(slice, per_ms);
  return 1000 * per_ms / slice.rate;
}

void playback_cursor::advance(double distance) noexcept {
  // compensate for rounding over long, looping notes.
  const double step = distance - remainder;
  const double next = position + step;
  remainder = next - position - step;
  position = next;
}

double table_path::returning() const noexcept {
  return signal::smoothstep(mix);
}

table_step table_path::advance(const render_slice& slice, const control_values& m) noexcept {
  const bool first = clock.expected < 0;
  if (first) {
    // starting a scan under a held key starts at the handle.
    clock.expected = slice.age_ms;
  }
  const auto step = clock.begin_scan(slice, m);
  if (first || !slice.elapsed) {
    const double turns = clock.position + step * (slice.frames + slice.remaining);
    double x = signal::unit(turns);
    target = 0;
    if (m.clock() == 1) {
      const double phase = turns - std::floor(clock.position + 1e-10);
      const double join = m.fade() * .01;
      // even a zero-length return gets a single control ramp. a reset
      // must not sweep through unrelated waves on the way home.
      const bool closing = phase >= 1. - 1e-10;
      x = closing ? 1. : signal::unit(phase / (1. - join));
      if (closing) {
        target = 1;
      } else if (join) {
        target = signal::unit((phase - (1. - join)) / join);
      }
    } else if (m.clock() == 2) {
      x = 1 - std::abs(2 * signal::fraction(turns * .5) - 1);
    }
    travel = m.curve() ? signal::bend(x, signal::factor(m.curve())) : x;
  }
  clock.advance(step * slice.frames);

  const bool closing = target == 1 && !slice.remaining;
  const auto fade = slice.ramp_to(mix, target);
  if (closing) {
    mix = 0;
  }
  return {travel, fade, closing};
}

} // namespace knf::dsp
