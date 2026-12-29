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

  const bool cloud = m.gate() == 0;
  const bool strike = m.gate() == 2;
  const double frames = m.size() * .001 * slice.rate;
  const double scan = strike ? 0 : m.speed() * sample.rate / slice.rate;
  const double spray = std::min(.5 * region.span, m.spray() * .001 * sample.rate);
  const double density = cloud ? m.density() : 0;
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
    // Symmetric windows at integer overlap can reconstruct the dry cut.
    const double peak = cloud ? .5 : grain::peak(m.size(), m.skew());
    g.rise = .5 / peak;
    g.fall = .5 / (1 - peak);
    // A pulse picks the sound under the pointer now. A cloud aims at
    // where the moving scan head will be when the window peaks.
    const double lead = (peak - phase) * frames * ((cloud ? scan : 0) - region.step);
    g.position = head() + lead + random.next() * spray;
  };
  const bool fresh = std::abs(slice.age_ms - play.expected) > .1;
  play.restart(slice, scan * slice.rate * .001);
  if (fresh) {
    count = 0;
  }
  if (fresh || gate != m.gate()) {
    gate = unsigned(m.gate());
    edge = {};
    peaks = {};
    launch = 0;
    if (strike) {
      start(0);
    }
    // A cloud starts full, including on a short drum hit.
    for (unsigned i = 0; i < density; ++i) {
      start(i / density);
    }
  }
  if (gate == 1) {
    const bool fire = edge.crosses(m, slice.frame, slice.rate) && count < grains.size();
    peaks.observe(m, fire);
    if (fire) {
      start(0);
    }
  }
  out.stereo = m.spread() != 0;
  for (unsigned i = 0; i < slice.frames; ++i) {
    if (launch >= 1) {
      launch -= 1;
      start(0);
    }
    double mono = 0, side = 0, sum = 0;
    for (unsigned j = 0; j < count;) {
      auto& g = grains[j];
      const double envelope = signal::sine(g.window_phase() * .5);
      const double weight = envelope * envelope * g.gain;
      const double value = region.read(region.wrap(g.position), g.cursor) * weight;
      sum += weight;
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
    // A flurry of triggers should crossfade, even at the same position.
    const double scale = !cloud && sum > 1 ? 1 / sum : 1;
    out.audio[i] = float(mono * scale);
    if (out.stereo) {
      out.side[i] = float(side * scale * m.spread() * .01);
    }
    launch += density / frames;
    play.advance(scan);
  }
  return region.point(head()) / region.last;
}

} // namespace knf::dsp
