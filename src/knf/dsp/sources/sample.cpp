#include "knf/dsp/sinc.hpp"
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
  int first, length, period;

  cut(const control_values& m, const recording& sample, const render_slice& slice) noexcept
      : data(sample.audio), last(double(data.size() - 1)), origin(m.start() * .01 * last) {
    const double end = m.end() * .01 * last;
    first = int(std::ceil(std::min(origin, end) - 1e-8));
    length = std::max(1, int(std::floor(std::max(origin, end) + 1e-8)) - first + 1);
    period = !m.clock() ? 0 : m.clock() == 2 ? 2 * length : length;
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

  // Extend only this cut at either edge. A loop wraps and a bounce
  // reflects, even if the next hit in the file is just one sample away.
  double frame(int j) const noexcept {
    if (j < 0 || j >= length) {
      if (!period) {
        return 0;
      }
      j %= period;
      if (j < 0) {
        j += period;
      }
      if (j >= length) {
        j = period - 1 - j;
      }
    }
    return data[first + j];
  }

  double read(double u, const sinc::playback& filter, double& cursor) const noexcept {
    cursor = point(u) / last;
    const double x = origin + direction * u - first;
    double value = 0;
    if (x >= filter.radius && x + filter.radius < length) {
      filter.taps(x, [&](int j, double w) { value += w * data[first + j]; });
    } else {
      filter.taps(x, [&](int j, double w) { value += w * frame(j); });
    }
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
  const sinc::playback filter(region.step);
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
    out[i] = float(region.read(u, filter, cursor));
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
    source_output& out,
    std::span<const trigger_event> events,
    unsigned selection
) noexcept {
  if (sample.audio.size() < 2) {
    std::fill_n(out.audio.begin(), slice.frames, 0);
    reader.emplace<playback_cursor>();
    return -1;
  }

  if (m.clock() == catalog::orbit_read) {
    const auto window = orbit_window::from(m, sample.audio.size(), sample.rate);
    const auto hz = sample_hz(m, slice.hz);
    auto& orbit = select<sample_orbit>();
    orbit.render(sample, window, hz, slice, shared, std::span(out.audio).first(slice.frames));
    return window.centre;
  }

  if (file != sample.id) {
    file = sample.id;
    reader.emplace<playback_cursor>();
  }
  if (m.clock() == catalog::grain_read) {
    return select<grain_player>().render(m, sample, slice, random, out, events, selection);
  }
  const cut region(m, sample, slice);
  return play_cut(select<playback_cursor>(), region, m.clock(), slice, out.audio);
}

double sample_source::grain_player::render(
    const control_values& m,
    const recording& sample,
    const render_slice& slice,
    noise_random& random,
    source_output& out,
    std::span<const trigger_event> events,
    unsigned selection
) noexcept {
  const cut region(m, sample, slice);
  const bool cloud = m.gate() == 0;
  const bool strike = m.gate() == 2;
  const bool hits = m.gate() == catalog::hit_launch;
  const hit_pattern pattern(m);
  const auto capacity = hits ? grains.size() : trigger_limit;
  const double frames = m.size() * .001 * slice.rate;
  const double scan = strike ? 0 : m.speed() * sample.rate / slice.rate;
  const double spray = std::min(.5 * region.span, m.spray() * .001 * sample.rate);
  const double density = cloud ? m.density() : 0;
  const double home = m.seek() * .01 * (region.span - 1);
  const auto head = [&] { return region.wrap(home + play.position); };
  const auto start = [&](double phase, const trigger_event* hit = nullptr) {
    if (count >= capacity) {
      return;
    }
    auto& g = grains[count++];
    g.phase = phase;
    g.increment = 1 / frames;
    g.gain = 2 / std::max(2., density);
    g.strength = hit ? hit->strength : 1;
    g.contact = hit ? 1u << hit->row : 0;
    struck |= g.contact;
    // Latch the interval for this grain only. Later hits can overlap
    // without moving its pitch, while a live bend still moves the chord.
    g.ratio = hit && m.pitch_source() && hit->hz > 0 && slice.hz > 0
                  ? std::pow(hit->hz / slice.hz, m.track() * .01)
                  : 1;
    g.pan = random.next();
    // Symmetric windows at integer overlap can reconstruct the dry cut.
    const double peak = cloud ? .5 : grain::peak(m.size(), m.skew());
    g.rise = .5 / peak;
    g.fall = .5 / (1 - peak);
    // A pulse picks the sound under the pointer now. A cloud aims at
    // where the moving scan head will be when the window peaks.
    const double lead = (peak - phase) * frames * ((cloud ? scan : 0) - region.step * g.ratio);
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
    struck = 0;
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
    const bool fire = edge.crosses(m, slice.frame, slice.rate) && count < capacity;
    peaks.observe(m, fire);
    if (fire) {
      start(0);
    }
  }

  if (!hits) {
    events = {};
    selection = 0;
  }
  if (selection) {
    out.monitor = source_tap::preview;
  }
  out.stereo = m.spread() != 0;
  for (unsigned i = 0; i < slice.frames; ++i) {
    while (!events.empty() && events.front().frame == i) {
      const auto& event = events.front();
      if (pattern(event)) {
        peaks.observe(event.strength, count < capacity);
        start(0, &event);
      }
      events = events.subspan(1);
    }
    if (launch >= 1) {
      launch -= 1;
      start(0);
    }

    double mono = 0, side = 0, sum = 0;
    double selected = 0, selected_side = 0;
    for (unsigned j = 0; j < count;) {
      auto& g = grains[j];
      const double envelope = signal::sine(g.window_phase() * .5);
      const double weight = envelope * envelope * g.gain;
      // crossfade the windows, preserving the played accents even above unity.
      const double step = region.step * g.ratio;
      const double value =
          region.read(region.wrap(g.position), sinc::playback(step), g.cursor) * weight *
          g.strength;
      sum += weight;
      mono += value;
      side += g.pan * value;
      if (selection & g.contact) {
        selected += value;
        selected_side += g.pan * value;
      }
      g.position += step;
      g.phase += g.increment;
      if (g.phase >= 1) {
        g = grains[--count];
      } else {
        ++j;
      }
    }

    // the tap shares the real pan, scan and overlap with the running mix.
    const double scale = !cloud && sum > 1 ? 1 / sum : 1;
    const auto write = [&](sample_block& mid, sample_block& width, double x, double y) {
      mid[i] = float(x * scale);
      if (out.stereo) {
        width[i] = float(y * scale * m.spread() * .01);
      }
    };
    write(out.audio, out.side, mono, side);
    if (selection) {
      write(out.preview, out.preview_side, selected, selected_side);
    }

    launch += density / frames;
    play.advance(scan);
  }
  return region.point(head()) / region.last;
}

} // namespace knf::dsp
