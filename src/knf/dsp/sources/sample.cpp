#include "knf/dsp/sources/source.hpp"

namespace knf::dsp {
namespace {

double rate_ratio(const control_values& m, double played_hz, double root) noexcept {
  const double transpose = std::exp2((m.pitch() + .01 * m.cents()) / 12);
  return transpose * std::pow(played_hz / root, m.track() * .01);
}

struct cut {
  std::span<const float> data;
  double last, origin, direction, span, fade, step;

  cut(const control_values& m, const recording& sample, const render_slice& slice) noexcept
      : data(sample.audio), last(double(data.size() - 1)), origin(m.start() * .01 * last) {
    const double end = m.end() * .01 * last;
    direction = origin < end ? 1 : -1;
    span = std::abs(end - origin) + 1;
    fade = std::min(span * .5, m.fade() * sample.rate * .001);
    const double speed = rate_ratio(m, slice.hz, signal::hz(m.root()));
    step = speed * sample.rate / slice.rate;
  }

  double wrap(double position) const noexcept {
    if (position >= 0 && position < span) {
      return position;
    }
    return position - span * std::floor(position / span);
  }

  double point(double position) const noexcept {
    return std::clamp(origin + direction * std::clamp(position, 0., span - 1), 0., last);
  }

  double read(double u, double& cursor) const noexcept {
    const double x = point(u);
    cursor = x / last;
    const auto j = static_cast<std::size_t>(x);
    const double a = data[j];
    const double value = a + (x - j) * (data[std::min(j + 1, data.size() - 1)] - a);
    return fade ? value * signal::unit(std::min(u, span - u) / fade) : value;
  }
};

double play_cut(
    playback_cursor& play,
    const cut& region,
    double clock,
    const render_slice& slice,
    sample_block& out
) noexcept {
  play.restart(slice, region.step * slice.rate * .001);
  double cursor = -1;
  for (unsigned i = 0; i < slice.frames; ++i, play.position += region.step) {
    double u = play.position;
    if (u >= region.span) {
      if (!clock) {
        std::fill(out.begin() + i, out.begin() + slice.frames, 0);
        play.position += region.step * (slice.frames - i);
        return -1;
      }
      u = std::fmod(u, clock == 1 ? region.span : region.span * 2);
      if (u >= region.span) {
        u = region.span * 2 - 1 - u;
      }
    }
    out[i] = float(region.read(u, cursor));
  }
  return cursor;
}

} // namespace

double sample_hz(const control_values& m, double played_hz) noexcept {
  const double root = signal::hz(m.root());
  return root * rate_ratio(m, played_hz, root);
}

double sample_source::render(
    const control_values& m,
    const recording& sample,
    const render_slice& slice,
    sample_orbit::scan& shared,
    source_output& out
) noexcept {
  if (sample.audio.size() < 2) {
    std::fill_n(out.audio.begin(), slice.frames, 0);
    count = 0;
    return -1;
  }
  const unsigned mode = m.clock() < catalog::grain_read ? 0 : unsigned(m.clock());
  if (file != sample.id || reader != mode) {
    file = sample.id;
    if (reader == catalog::orbit_read && mode != reader) {
      orbit = {};
    }
    reader = mode;
    play = {};
    count = 0;
  }
  if (mode == catalog::orbit_read) {
    const auto window = orbit_window::from(m, sample.audio.size(), sample.rate);
    const auto hz = sample_hz(m, slice.hz);
    orbit.render(sample, window, hz, slice, shared, std::span(out.audio).first(slice.frames));
    return window.centre;
  }

  const cut region(m, sample, slice);
  if (!mode) {
    return play_cut(play, region, m.clock(), slice, out.audio);
  }

  const double frames = m.size() * .001 * slice.rate;
  const double scan = m.speed() * sample.rate / slice.rate;
  const double spray = std::min(.5 * region.span, m.spray() * .001 * sample.rate);
  const double density = m.density();
  const double home = m.seek() * .01 * (region.span - 1);
  const auto head = [&] { return region.wrap(home + play.position); };
  const auto start = [&](double phase) {
    if (count == grains.size()) {
      return;
    }
    auto& g = grains[count++];
    g.phase = phase;
    g.increment = 1 / frames;
    g.gain = 2 / std::max(2., density);
    g.pan = random.next();
    // Aim the centre of this window at the moving scan head. With pitch
    // and scan at 1x, no spray and integer overlap, the windows add to unity.
    const double lead = (.5 - phase) * frames * (scan - region.step);
    g.position = head() + lead + random.next() * spray;
  };
  if (std::abs(slice.age_ms - play.expected) > .1) {
    count = 0;
    // Fill the overlapping windows immediately, including on a short drum hit.
    for (unsigned i = 0; i < density; ++i) {
      start(i / density);
    }
    launch = 0;
    play.expected = slice.age_ms;
  }
  play.restart(slice, scan * slice.rate * .001);
  out.stereo = m.spread() != 0;
  for (unsigned i = 0; i < slice.frames; ++i) {
    if (launch >= 1) {
      launch -= 1;
      start(0);
    }
    double mono = 0, side = 0;
    for (unsigned j = 0; j < count;) {
      auto& g = grains[j];
      const double envelope = signal::sine(g.phase * .5);
      const double value =
          region.read(region.wrap(g.position), g.cursor) * envelope * envelope * g.gain;
      mono += value;
      side += g.pan * value;
      g.position += region.step;
      g.phase += g.increment;
      if (g.phase >= 1) {
        g = grains[--count];
      } else {
        ++j;
      }
    }
    out.audio[i] = float(mono);
    if (out.stereo) {
      out.side[i] = float(side * m.spread() * .01);
    }
    launch += density / frames;
    play.advance(scan);
  }
  return region.point(head()) / region.last;
}

} // namespace knf::dsp
