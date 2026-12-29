#include "knf/dsp/sources/trajectory.hpp"

#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/curved.hpp"
#include "knf/dsp/sources/source.hpp"

#include <algorithm>
#include <cmath>

namespace knf::dsp {
namespace {

constexpr auto radius = phase_projection::radius;
constexpr auto taps = phase_projection::taps;

struct prediction {
  double cosine, curvature;
  double confidence;
  bool needed;
};

// first smooth the increments for the frequency estimate. differentiating
// a slow pm signal twice would amplify single-precision noise right where
// the oscillator almost stops. the audible clock still uses the raw step.
prediction fit(phase_projection& state, double step, double sine_pitch) noexcept {
  constexpr double memory = .75;
  const double previous = state.last - memory * state.prior;
  const double displacement = step + memory * state.last;

  // the filtered sequence obeys the same sinusoidal recurrence
  // (x[n] + x[n-2])/2 = cos(w) x[n-1]. undo the filter to predict
  // the next increment in the original clock.
  const double middle = .5 * (displacement + state.prior);
  state.power = state.power * .5 + state.last * state.last;
  state.product = state.product * .5 + state.last * middle;
  state.total = state.total * .5 + middle * middle;

  const double power = state.power + 1.e-20;
  const double cosine = std::clamp(state.product / power, -.98, 1.);
  const double error = state.total - cosine * (2 * state.product - cosine * state.power);
  const double next = (2 * cosine - memory) * displacement - state.last;
  const double curvature = next - step;
  const double sum = step + previous;
  const double change = step - previous;
  state.prior = state.last;
  state.last = displacement;

  // peak acceleration is independent of this cycle's angle. a straight
  // tangent suffices until its drift across the window reaches 1/32 turn.
  const double acceleration =
      std::sqrt(change * change + (1 - cosine) / (1 + cosine) * sum * sum);

  // compare the error to curvature. leave room for rounding in
  // the incoming float samples near a slow turn.
  const double reference = (1 - cosine) * (1 - cosine) * power;
  const double miss = std::max(0., error) / (reference + 1e-8);
  constexpr double lock = 1e-5, release = 1e-3;
  const double confidence = signal::unit((release - miss) / (release - lock));
  bool needed = .5 * radius * radius * acceleration > 1. / 32;

  // a sine has no sharp edges. leave it untouched if even a generous
  // estimate of the sideband span is clear of nyquist.
  if (needed && sine_pitch > 0) {
    const double chord = std::sqrt(2 - 2 * cosine);
    const double velocity = acceleration / std::max(chord, 1.e-12);
    needed = sine_pitch + 4 * chord / signal::tau + 2 * velocity > .45;
  }
  return {cosine, curvature, confidence, needed};
}

} // namespace

void projected_cycle::frame::trace(
    phase_projection& state, double step, double sine_pitch
) noexcept {
  auto [cosine, curvature, confidence, needed] = fit(state, step, sine_pitch);

  // prime a full window, then crossfade within one more radius.
  // if the trajectory breaks abruptly, discard its estimate immediately.
  if (needed && confidence >= 1) {
    state.fill = std::min(state.fill + 1, taps + radius);
  } else if (state.fill) {
    --state.fill;
  }
  active = state.fill > 0;
  mix = signal::smoothstep(signal::unit((double(state.fill) - taps) / radius)) * confidence;
  if (!active) {
    return;
  }

  // only predict the next interval entering the filter. its phase is
  // relative to the sample's actual clock, which is never advanced here.
  double a = -step, b = 0;
  for (unsigned i = 0; i < radius; ++i) {
    const double next = 2 * cosine * b - a + curvature;
    a = b;
    b = next;
  }

  points.front() = a;
  points.back() = b;
  for (unsigned n = divisions; n > 1; n /= 2) {
    cosine = std::sqrt(.5 + .5 * cosine);
    curvature *= .5 / (1 + cosine);
    for (unsigned j = 0; j < divisions; j += n) {
      points[j + n / 2] = (points[j] + points[j + n] - curvature) * (.5 / cosine);
    }
  }

  // each quadratic agrees at both ends and at its midpoint.
  const double half = std::sqrt(.5 + .5 * cosine);
  const double scale = 1 / (half * (1 + half));
  for (unsigned j = 0; j < divisions; ++j) {
    const double x = points[j], y = points[j + 1];
    const double bend = ((cosine - 1) * (x + y) + curvature) * scale;
    bends[j] = bend;

    // a monotone piece may not span two resets. reserve half a turn per
    // sample for the member's own pitch.
    if (std::abs(y - x) + .25 * std::abs(bend) > 1 - .5 / divisions) {
      active = false;
      mix = 0;
      state.fill = 0;
      return;
    }
  }
  audio = {};
  side = {};
}

void projected_cycle::prepare(
    phase_projection& state, std::span<const phase_motion> motion, double sine_pitch
) noexcept {
  if (motion.empty()) {
    if (state.power || state.fill || state.last) {
      state = {};
    }
    return;
  }
  for (unsigned i = 0; i < motion.size(); ++i) {
    frames[i].trace(state, motion[i].increment, sine_pitch);
    enabled |= frames[i].active;
  }
}

// within a quarter-sample arc the phase is a quadratic in u. integrate
// the waveform against 1 and (2u-1) so we preserve both area and timing.
struct projected_cycle::arc {
  double left, right, bend;

  double at(double u) const noexcept {
    return left + u * ((right - left) + (u - 1) * bend);
  }

  // both ends can be on the same side of an edge. split at the vertex
  // before testing each monotone piece for crossings.
  template <bool ordered = false>
#if defined(NDEBUG) && __has_cpp_attribute(gnu::always_inline)
  // keep the endpoint and both edge positions in registers between quarter samples.
  [[gnu::always_inline]]
#endif
  void crosses(double width, const auto& hit) const noexcept {
    const double slope = right - left - bend;
    const auto cut = [&](double from, double to, double offset, bool split) {
      if (from == to) {
        return;
      }
      const double height = std::max(from, to) + offset - left;
      const double direction = from < to ? 1. : -1.;
      const double speed = std::sqrt(std::max(0., slope * slope + 4 * bend * height));

      // select the root with the correct velocity, avoiding cancellation.
      const double root = direction * slope > 0 ? 2 * height / (slope + direction * speed)
                                                : (direction * speed - slope) / (2 * bend);
      hit(signal::unit(root), direction, speed, split);
    };

    bool turns = std::abs(right - left) < std::abs(bend);
    double lo = std::floor(left), first = std::floor(left - width);
    double end = turns ? left - slope * slope / (4 * bend) : right;
    for (;;) {
      const double hi = std::floor(end), last = std::floor(end - width);

      // crossing both edges can reverse their order. the curved
      // integrator needs chronological cuts. the linear terms commute.
      const bool starts_below = lo != first;
      const bool split_first = ordered && (starts_below == (lo < hi));
      if (split_first) {
        cut(first, last, width, true);
      }
      cut(lo, hi, 0, false);
      if (!split_first) {
        cut(first, last, width, true);
      }

      if (!turns) {
        return;
      }
      turns = false;
      lo = hi;
      first = last;
      end = right;
    }
  }

#if defined(NDEBUG) && __has_cpp_attribute(gnu::always_inline)
  [[gnu::always_inline]]
#endif
  moment linear(cycle_edges edges) const noexcept {
    const auto [width, reset, split, slope] = edges;

    // extend the initial line across the arc. each edge adds a step
    // and a change of slope from the crossing to the end.
    const double p = signal::fraction(left);
    const double z = width + (std::floor(left - width) - std::floor(left));
    const double rise = -(reset + split) - slope * z;
    const double travel = right - left;
    moment out{
        rise * (p - .5 + .5 * travel - bend / 6) + (split + .5 * slope * z) * z,
        rise * travel / 6
    };

    crosses(width, [&](double t, double direction, double speed, bool second) {
      const double tail = 1 - t;
      const double jump = direction * (second ? split : reset) * tail;
      const double change = (second ? -slope : slope) * tail * tail;
      const double ramp = change * speed;
      const double curve = change * direction * bend * tail;
      const double area = jump + ramp * .5 + curve / 3;
      out.area += area;
      out.tilt += area - tail * (jump + ramp / 3 + curve / 6);
    });
    return out;
  }

  template <bool fold> moment curved(const cycle_bend& shape) const noexcept {
    moment out{};
    // gauss-legendre on smooth pieces. the bent sine changes slope
    // at both edges, while fold is smooth even across a wrap.
    const auto range = [&](double a, double b) {
      const double centre = .5 * (a + b), half = .5 * (b - a);
      const auto point = [&](double u) {
        if (!fold && shape.width == .5) {
          return signal::sine(at(u));
        }
        return curved_wave<fold>::cycle(signal::fraction(at(u)), shape, signal::sine);
      };
      const auto pair = [&](double node, double weight) {
        const double span = half * node;
        const double l = point(centre - span), r = point(centre + span);
        const double area = half * weight * (r + l);
        out.area += area;
        out.tilt += (2 * centre - 1) * area + (2 * half * weight * span) * (r - l);
      };
      if constexpr (fold) {
        pair(.3399810435848563, .6521451548625461);
        pair(.8611363115940526, .3478548451374538);
      } else if (shape.width == .5) {
        pair(.5773502691896257, 1);
      } else {
        const double mid = half * (8. / 9) * point(centre);
        out.area += mid;
        out.tilt += (2 * centre - 1) * mid;
        pair(.7745966692414834, 5. / 9);
      }
    };

    double start = 0;
    if constexpr (!fold) {
      if (shape.width != .5) {
        crosses<true>(shape.width, [&](double end, double, double, bool) {
          range(start, end);
          start = end;
        });
      }
    }
    range(start, 1.);
    return out;
  }
};

double projected_cycle::voice::add(
    unsigned i, double p, double rate, double weight, const auto& integrate
) const noexcept {
  auto& frame = cycle->frames[i];
  if (!frame.active) {
    return 1;
  }

  const double centre = cycle->control(level, i) * gain * weight;
  const double side = cycle->control(pan, i) * gain * weight;
  const double origin = p + rate * (radius - 1);
  double left = origin + frame.points[0];
  for (unsigned j = 0; j < divisions; ++j) {
    const double right = origin + double(j + 1) / divisions * rate + frame.points[j + 1];
    const auto point = integrate(arc{left, right, frame.bends[j]});
    frame.audio[j].add(point, centre);
    frame.side[j].add(point, side);
    left = right;
  }
  return 1 - frame.mix;
}

double projected_cycle::voice::linear(
    unsigned i, double p, double rate, double weight, cycle_edges edges
) const noexcept {
  return add(i, p, rate, weight, [&](const arc& a) { return a.linear(edges); });
}

double projected_cycle::voice::curved(
    unsigned i, double p, double rate, double weight, const cycle_bend& shape, bool fold
) const noexcept {
  return add(i, p, rate, weight, [&](const arc& a) {
    return fold ? a.curved<true>(shape) : a.curved<false>(shape);
  });
}

// project the windowed low-pass kernel onto the same two moments. the
// linear basis has energy 1/3. build this small shared table off the audio thread.
auto projected_cycle::kernel() noexcept {
  std::array<interval, taps> coefficients{};
  constexpr unsigned samples = 32;
  double total = 0;
  for (unsigned cell = 0; cell < divisions; ++cell) {
    for (unsigned i = 0; i < samples; ++i) {
      const double u = (i + .5) / samples;
      const double x = radius - 1 + (cell + u) / divisions;
      for (unsigned j = 0; j < taps; ++j) {
        const double t = signal::pi * (x - j);
        const double window = .5 + .5 * std::cos(t / radius);
        const double h = window * std::sin(t) / t;
        coefficients[j][cell].add({1., 3 * (2 * u - 1)}, h);
        total += h;
      }
    }
  }
  for (auto& row : coefficients) {
    for (auto& [area, tilt] : row) {
      area /= total;
      tilt /= total;
    }
  }
  return coefficients;
}

const std::array<projected_cycle::interval, taps> projected_cycle::filter = kernel();

void projected_cycle::finish(
    phase_projection& state, source_output& out, unsigned n, const source_input& input
) const noexcept {
  const auto filter_channel = [&](auto& tail, auto& samples, interval frame::* channel) {
    std::array<double, quantum + taps> work;
    std::copy(tail.begin(), tail.end(), work.begin());
    std::fill_n(work.begin() + taps, n, 0.);
    for (unsigned i = 0; i < n; ++i) {
      const auto& point = frames[i];
      if (point.active) {
        const auto& source = point.*channel;
        for (unsigned k = 0; k < taps; ++k) {
          double value = 0;
          for (unsigned j = 0; j < divisions; ++j) {
            const auto& edge = source[j];
            const auto& tap = filter[k][j];
            value += tap.area * edge.area + tap.tilt * edge.tilt;
          }
          work[i + k] += value;
        }
      }
      samples[i] += float(work[i] * point.mix * input.ring[i]);
    }
    std::copy_n(work.begin() + n, taps, tail.begin());
  };

  filter_channel(state.audio, out.audio, &frame::audio);
  if (out.stereo) {
    filter_channel(state.side, out.side, &frame::side);
  } else {
    state.side = {};
  }
}

} // namespace knf::dsp
