#include "knf/dsp/sources/contact.hpp"
#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/source.hpp"

#include <algorithm>
#include <cmath>
#include <limits>

namespace knf::dsp {
namespace {

static_assert(limits::contacts < std::numeric_limits<unsigned>::digits);

struct phasor {
  double x, y;
};

phasor circle(double cycles) noexcept {
  const auto [s, c] = signal::sine.quadrature(signal::fraction(cycles));
  return {c, s};
}

std::uint32_t origin(std::uint32_t seed) noexcept {
  return seed * 2654435761u;
}

// the address is a physical noise knot. thinning the block, soloing another
// point or changing device rate cannot change which random values we use.
phasor knot(std::uint32_t x) noexcept {
  x = (x ^ (x >> 16)) * 0x7feb352du;
  x = (x ^ (x >> 15)) * 0x846ca68bu;
  x ^= x >> 16;
  return circle(x * 0x1p-32);
}

// a cubic B-spline's half-power bandwidth is about .455 of the knot rate.
// random quadrature amplitudes put this band either side of the carrier.
struct noise_band {
  std::uint32_t start;
  std::uint32_t next{};
  std::array<phasor, 4> points;

  double operator()(double pos, phasor carrier) noexcept {
    const auto k = std::uint32_t(pos);
    if (next != k + 1) {
      if (next && next == k) {
        for (unsigned i = 0; i < 3; ++i) {
          points[i] = points[i + 1];
        }
        points.back() = knot(start + k + 3);
      } else {
        for (unsigned i = 0; i < 4; ++i) {
          points[i] = knot(start + k + i);
        }
      }
      next = k + 1;
    }

    const double u = pos - k;
    const double v = 1 - u;
    auto cubic = [](double x) { return x * x * x; };
    const double a = cubic(v);
    const double b = 4 + u * u * (3 * u - 6);
    const double c = 4 + v * v * (3 * v - 6);
    const double d = cubic(u);

    const auto project = [&](phasor p) { return p.x * carrier.x + p.y * carrier.y; };
    return (a * project(points[0]) + b * project(points[1]) + c * project(points[2]) +
            d * project(points[3])) *
           (1.38 / 6);
  }
};

} // namespace

contact_controls::contact_controls(
    const control_values& m, double reference_hz, double duration
) noexcept {
  time = m.stretch() * duration;
  spacing = m.spacing();
  pitch = std::exp2(m.pitch() / 12) * std::pow(reference_hz / signal::hz(60), m.track() * .01);
  touch = m.touch() * .01;
}

contact_shape::contact_shape(
    const contact_point& p, const contact_controls& controls, double rate
) noexcept {
  touch = controls.touch;
  rise = std::max(std::max(.06, 2000. / rate), p.rise * controls.time);
  decay = std::max(std::max(.08, 2500. / rate), p.decay * controls.time);
  pitch = p.hz * controls.pitch;
  bend = pitch * (std::exp2(p.bend / 12.) - 1.);
  sweep = std::max(.08, p.sweep * controls.time);

  // a soft palm masks the high contacts first. pressure leaves the peak
  // position and phase alone so the low body stays aligned.
  const double treble = 1.17 * p.hz / (p.hz + 1050.);
  level = p.level * .01 * std::exp2(touch * treble * (touch < 0 ? 1.65 : 1.));
  width = std::min(p.width * controls.pitch, rate * .25);

  // track the occupied bandwidth through the sweep. a high attack may
  // start above nyquist and still have an audible landing.
  edge = .488 * rate - .72 * width;
  margin = .08 * rate + .49 * width;
  if (pitch + std::max(0., bend) <= edge - margin) {
    margin = 0;
  }
}

double contact_shape::envelope(double elapsed_ms) const noexcept {
  if (elapsed_ms <= 0 || elapsed_ms >= rise + decay) {
    return 0.;
  }
  if (elapsed_ms < rise) {
    const double u = elapsed_ms / rise;
    return signal::smoothstep(u + touch * u * (1 - u));
  }

  // finite support, flat at both ends, with most of the energy near the peak.
  const double u = (elapsed_ms - rise) / decay;
  const double square = (1 - u) * (1 - u);
  return square * square * (1 + 4 * u);
}

double contact_shape::frequency(double elapsed_ms) const noexcept {
  const double u = std::clamp(1 - (elapsed_ms - rise) / sweep, 0., 1.);
  return pitch + bend * u * u;
}

double contact_shape::gain(double elapsed_ms) const noexcept {
  const double window = envelope(elapsed_ms);
  if (!margin) {
    return window;
  }
  return window *
         signal::smoothstep(std::clamp((edge - frequency(elapsed_ms)) / margin, 0., 1.));
}

double contact_shape::cycles(double elapsed_ms) const noexcept {
  // phase is centred on the peak. integrate the sweep, independently of the
  // tail length, so a contact still lands at the same pitch when damped.
  const double t = elapsed_ms - rise;
  const double u = std::clamp(t / sweep, 0., 1.);
  const double span = t < 0 ? t : sweep * u * (1 - u + u * u / 3.);
  return .001 * (t * pitch + bend * span);
}

void contact_source::place(double origin, double factor) noexcept {
  // change only the wait still ahead of each impact. played contacts keep
  // their original start and therefore their phase, envelope and grain.
  const double ratio = factor / spacing;
  spacing = factor;
  end = 0;
  for (auto& tap : std::span(taps).first(size)) {
    auto& point = tap.point;
    if (point.at > origin) {
      point.at = origin + (point.at - origin) * ratio;
    }
    end = std::max(end, point.at + point.rise + point.decay);
  }
}

// strike geometry belongs to this hit. changing a drawing or the noise
// seed mid-roll leaves older tails intact. touch, timing and pitch stay live.
void contact_source::strike(
    const contact_pattern& pattern, const control_values& m, double at, double step
) noexcept {
  // four knots in either direction let nearby strokes share some grain.
  // only the address wraps. keep the interpolation phase nonnegative.
  const double shift = .04 * m.texture();
  const double whole = std::floor(shift);
  address = origin(unsigned(m.seed()) * 68099u) + std::uint32_t(int(whole));
  fraction = shift - whole;

  size = unsigned(pattern.points.size());
  offset = at;
  frames = 0;
  for (unsigned i = 0; i < size; ++i) {
    taps[i] = {pattern.points[i]};
  }
  raking = m.clock() == 1;
  if (pressed) {
    // play the picked ridges together, preserving their row and noise seed.
    for (auto& tap : std::span(taps).first(size)) {
      tap.point.at = 0;
    }
  } else if (raking) {
    hand = m.seek();
    for (unsigned i = 0; i < size; ++i) {
      auto& ridge = ridges[i];
      ridge.outgoing.active = false;
      ridge.remaining = 0;
      ridge.centre = -1;
    }
    return;
  }
  spacing = 1;
  place(0, m.spacing());

  // waking a source in a ringing note must not replay earlier strikes.
  for (auto& tap : std::span(taps).first(size)) {
    tap.pending = tap.point.at > at - step;
  }
}

void contact_source::render_tap(
    tap& state,
    unsigned row,
    const contact_controls& controls,
    const render_slice& slice,
    source_output& out,
    bool listen,
    unsigned retire_at
) noexcept {
  const unsigned length = retire_at < slice.frames ? retire_at + ridge::release : slice.frames;
  const auto& point = state.point;
  const double step = 1000. / slice.rate;
  const auto sample_at = [&](double ms) {
    return unsigned(std::ceil(std::clamp(ms / step, 0., double(length)) - 1e-8));
  };
  const auto age = [&](unsigned j) {
    return (offset - point.at + double(frames + j) * interval) * controls.time;
  };

  const double start = age(0);
  const unsigned first = sample_at(-start);
  if (first == length) {
    return;
  }

  contact_shape shape(point, controls, slice.rate);
  shape.level *= state.strength;
  if (state.pending) {
    state.pending = false;
    if (out.events) {
      out.events->add(first, row, std::abs(shape.level), shape.pitch, state.direction);
    }
  }
  const unsigned stop = sample_at(shape.rise + shape.decay - start);
  if (stop <= first) {
    state.active = false;
    return;
  }

  const double begin_ms = age(first);
  const double knot_rate = shape.width * .001 / .455;
  const double phase = state.active ? state.phase - shape.cycles(begin_ms) : 0.;
  const double grain = state.active ? state.grain - begin_ms * knot_rate : fraction;
  if (!state.active) {
    state.level = shape.level;
    state.touch = shape.touch;
  }
  auto span = slice;
  span.frames -= first;
  const auto gain = span.ramp_to(state.level, shape.level);
  const auto pressure = span.ramp_to(state.touch, shape.touch);
  noise_band band{origin(unsigned(point.seed)) + address, 0, {}};

  for (unsigned j = first; j < stop; ++j) {
    const double t = age(j);
    const double cycles = phase + shape.cycles(t);
    const double sample = shape.width
                              ? band(std::max(0., grain + t * knot_rate), circle(cycles))
                              : signal::sine(.25 + cycles);
    const unsigned k = std::min(j - first, span.frames + span.remaining);
    shape.touch = pressure(k);
    float value = float(sample * shape.gain(t) * gain(k));
    if (j >= retire_at) {
      const double u = double(j - retire_at) / ridge::release;
      value *= float(1 - signal::smoothstep(u));
      if (j >= slice.frames) {
        auto& mark = ridges[row];
        const unsigned at = j - slice.frames;
        if (at < mark.remaining) {
          mark.tail[at] += value;
        } else {
          mark.tail[at] = value;
          mark.remaining = at + 1;
        }
        continue;
      }
    }
    out.audio[j] += value;
    if (listen) {
      out.detail[j] += value;
    }
  }

  // carry the carrier and the random trajectory together through a bend.
  state.phase = phase + shape.cycles(age(stop));
  state.grain = grain + age(stop) * knot_rate;
  state.active = stop == slice.frames;
}

void contact_source::cross(
    const control_values& m,
    const contact_pattern& pattern,
    const contact_controls& controls,
    const render_slice& slice,
    source_output& out,
    unsigned mask
) noexcept {
  const auto path = slice.ramp_to(hand, m.seek());
  const int travel = path.step > 0 ? 1 : -1;
  const std::uint8_t direction = travel > 0 ? 1 : 2;
  const bool enabled = !m.direction() || m.direction() == direction;
  const double speed = std::abs(path.step) * slice.rate * .01;
  const double strength = std::min(1., .3 + .35 * std::sqrt(speed));
  double last = 0;
  for (const auto& p : pattern.points) {
    last = std::max(last, p.at);
  }

  // One MIDI increment is less than the distance between the two edges.
  // A resting hand can wobble about the centre without a stream of retriggers.
  constexpr double margin = .45;
  for (unsigned i = 0; i < size; ++i) {
    auto& mark = ridges[i];
    auto& hit = taps[i];
    const auto& point = pattern.points[i];
    const double centre = ridge_position(point.at, last, point.place);
    if (centre != mark.centre) {
      // Moving a ridge past a resting hand does not strike it.
      mark.centre = centre;
      mark.side = path.start > centre ? 1 : path.start < centre ? -1 : 0;
    }
    const bool listen = mask & (1u << i);
    if (mark.remaining) {
      const unsigned count = std::min(mark.remaining, slice.frames);
      for (unsigned j = 0; j < count; ++j) {
        out.audio[j] += mark.tail[j];
        if (listen) {
          out.detail[j] += mark.tail[j];
        }
      }
      mark.remaining -= count;
      std::move(
          mark.tail.begin() + count,
          mark.tail.begin() + count + mark.remaining,
          mark.tail.begin()
      );
    }
    const double edge = mark.centre + travel * margin;
    if (path.step && travel * (hand - edge) >= 0 && mark.side != travel) {
      if (enabled && mark.side == -travel) {
        // Crossings between samples belong to the interval just traversed.
        // Ramp length includes any remaining fragment of this control step.
        const double crossing = (edge - path.start) / path.step;
        const double first =
            std::clamp(std::ceil(crossing - 1e-8), 1., double(slice.frames)) - 1;
        if (hit.active) {
          if (mark.outgoing.active) {
            render_tap(mark.outgoing, i, controls, slice, out, listen, unsigned(first));
          }
          mark.outgoing = hit;
        }
        hit = {point};
        hit.point.at = position() + first * interval;
        hit.strength = strength;
        hit.direction = direction;
        hit.pending = true;
      }
      mark.side = travel;
    }
    if (mark.outgoing.active) {
      render_tap(mark.outgoing, i, controls, slice, out, listen);
    }
    if (hit.active || hit.pending) {
      render_tap(hit, i, controls, slice, out, listen);
    }
  }
}

double contact_source::render(
    const control_values& m,
    const contact_pattern& pattern,
    const render_slice& slice,
    source_output& out,
    unsigned mask
) noexcept {
  std::fill_n(out.audio.begin(), slice.frames, 0.f);
  if (mask) {
    std::fill_n(out.detail.begin(), slice.frames, 0.f);
  }

  const contact_controls controls(m, slice.hz, slice.duration);
  const double time = controls.time;
  const double step = 1000. / (slice.rate * time);
  if (std::abs(expected - slice.age_ms) > .1 || raking != (m.clock() == 1) ||
      (raking && pattern.points.size() != size)) {
    strike(pattern, m, slice.age_ms / time, step);
  } else if (!raking && controls.spacing != spacing) {
    place(position(), controls.spacing);
  }
  expected = slice.age_ms + slice.frames * 1000. / slice.rate;

  // count integral samples while time is steady. the next slope starts
  // at the current position, even on a host block boundary.
  if (step != interval) {
    offset = position();
    frames = 0;
    interval = step;
  }

  if (raking && !pressed) {
    cross(m, pattern, controls, slice, out, mask);
    frames += slice.frames;
    return hand * .01;
  }

  // short points may be extended by the minimum rise and fall in samples.
  if (position() > end + std::max(5 * step, .15 / time)) {
    frames += slice.frames;
    return -1;
  }

  for (unsigned i = 0; i < size; ++i) {
    if (!pressed || (pressed & (1u << i))) {
      render_tap(taps[i], i, controls, slice, out, mask & (1u << i));
    }
  }
  frames += slice.frames;
  return position();
}

} // namespace knf::dsp
