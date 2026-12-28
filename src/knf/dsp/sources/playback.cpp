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

double sample_source::render(
    const control_values& m,
    const recording& sample,
    const render_slice& slice,
    sample_block& out
) noexcept {
  const auto& data = sample.audio;
  if (data.size() < 2) {
    std::fill_n(out.begin(), slice.frames, 0);
    return -1;
  }

  const auto last = double(data.size() - 1);
  const double origin = m.start() * .01 * last;
  const double end = m.end() * .01 * last;
  const double direction = origin < end ? 1 : -1;
  const double span = std::abs(end - origin) + 1;

  const double speed = std::exp2((m.pitch() + .01 * m.cents()) / 12) *
                       std::pow(slice.hz / signal::hz(m.root()), m.track() * .01);
  const double step = speed * sample.rate / slice.rate;
  const double fade = std::min(span * .5, m.fade() * sample.rate * .001);

  if (file != sample.id) {
    file = sample.id;
    play.expected = -1;
  }
  play.restart(slice, step * slice.rate * .001);

  double pos = -1;
  for (unsigned i = 0; i < slice.frames; ++i, play.position += step) {
    double u = play.position;
    if (u >= span) {
      if (!m.clock()) {
        std::fill(out.begin() + i, out.begin() + slice.frames, 0);
        play.position += step * (slice.frames - i);
        return -1;
      }
      u = std::fmod(u, m.clock() == 1 ? span : span * 2);
      if (u >= span) {
        u = span * 2 - 1 - u;
      }
    }

    const double x = std::clamp(origin + direction * std::clamp(u, 0., span - 1), 0., last);
    const auto j = static_cast<std::size_t>(x);
    const double a = data[j];
    const double value = a + (x - j) * (data[std::min(j + 1, data.size() - 1)] - a);
    out[i] = float(fade ? value * signal::unit(std::min(u, span - u) / fade) : value);
    pos = x;
  }
  return pos / last;
}

} // namespace knf::dsp
