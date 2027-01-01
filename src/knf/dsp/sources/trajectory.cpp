#include "knf/dsp/sources/trajectory.hpp"

#include "knf/dsp/signal.hpp"
#include "knf/dsp/sinc.hpp"
#include "knf/dsp/sources/curved.hpp"
#include "knf/dsp/sources/source.hpp"

#include <algorithm>
#include <cmath>
#include <limits>

namespace knf::dsp {
namespace {

// A slow reversal leaves room for a longer, steeper edge correction.
const edge_table<7> turning_edges(1.);

struct cubic_motion {
  double v, a, b;

  cubic_motion(const phase_motion& m, double rate) noexcept
      : v(rate + m.increment + .5 * m.second + m.third / 3), a(.5 * (m.second + m.third)),
        b(m.third / 6) {}

  double travel(double radius) const noexcept {
    return radius * (std::abs(v) + radius * (std::abs(a) + radius * std::abs(b)));
  }
};

} // namespace

void phase_motion::advance(double before, double after) noexcept {
  // Hold the excursion longer so passing through zero won't reopen
  // the bandwidth twice a cycle.
  const auto quiet = [](double x) { return std::abs(x) < 1e-12 ? 0. : x; };
  shift = .5 * (before + after);
  change = quiet(std::max(std::abs(after - before), .9375 * change));
  peak = quiet(std::max(std::abs(shift), (255. / 256) * peak));
  mean = quiet(mean + (shift - mean) / 64);
  third = before - increment - second;
  second = before - increment;
  increment = before;

  // Bound the driver's travel once for the whole stack. Each edge only
  // needs to add the distance its own clock can cover in the longest window.
  const double tangent = edges.radius * std::max(std::abs(shift), std::abs(mean));
  reach = std::max(tangent, cubic_motion(*this, 0).travel(turning_edges.radius));
}

double phase_motion::crossing(
    double phase, double rate, sweep edge, double jump, double slope
) const noexcept {
  const auto direct = [&] {
    return swept_edge(phase, rate + edge.shift, edge.amount, jump, slope);
  };
  // stay on the tangent unless the clock slows towards a stop.
  // large third differences make poor predictions for a rough driver.
  if (!jump || !change || std::abs(rate + shift) >= .75 * std::abs(rate) ||
      std::abs(third) >= .25 * peak) {
    return direct();
  }

  // near a stall the same edge can cross, turn back and cross again.
  // fit a cubic through the current phase and its three predecessors.
  const cubic_motion curve(*this, rate);
  const auto [v, a, b] = curve;

  // use only a window in which the nearest copy of the edge suffices.
  const bool wide = curve.travel(turning_edges.radius) <= .5;
  const double radius = wide ? turning_edges.radius : swept_edges.radius;
  const double distance = curve.travel(radius);
  if (distance > .5) {
    return direct();
  }
  const double p = phase < .5 ? phase : phase - 1;
  if (std::abs(p) > distance) {
    return 0;
  }
  const auto position = [&](double t) { return p + t * (v + t * (a + t * b)); };
  double left = -radius, sum = 0;
  const auto advance = [&](double right) {
    if (right <= left || right > radius) {
      return;
    }
    double lo = left, hi = right;
    left = right;
    const bool rising = position(lo) < 0;
    if ((position(hi) < 0) == rising) {
      return;
    }

    // keep the exact side at the sample, even on a stationary crossing.
    const bool past = hi <= 0 || (lo < 0 && (p < 0) != rising);
    // narrow to less than a quarter sample before interpolating.
    for (unsigned i = 0; i < 6; ++i) {
      const double mid = .5 * (lo + hi);
      if ((position(mid) < 0) == rising) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    const double t = lo - position(lo) * (hi - lo) / (position(hi) - position(lo));
    const double speed = std::abs(v + t * (2 * a + 3 * b * t));
    const double step = past == rising ? jump : -jump;
    sum += wide ? turning_edges.crossing(std::abs(t), speed, step, slope)
                : swept_edges.crossing(std::abs(t), speed, step, slope);
  };

  // cut at the zeros of velocity so each interval has at most one root.
  const double square = a * a - 3 * b * v;
  if (square > 0) {
    const double root = -a - std::copysign(std::sqrt(square), a);
    const double x = v / root;
    const double y = b ? root / (3 * b) : x;
    advance(std::min(x, y));
    advance(std::max(x, y));
  }
  advance(radius);
  return sum;
}

namespace {

constexpr auto radius = phase_projection::radius;
constexpr auto taps = phase_projection::taps;
constexpr double memory = .75;
constexpr double cosine_limit = .98;

struct prediction {
  double factor, lag, curvature;
  double confidence;
  bool needed;
};

// first smooth the increments for the frequency estimate. differentiating
// a slow pm signal twice would amplify single-precision noise right where
// the oscillator almost stops. the audible clock still uses the raw step.
prediction fit(phase_projection& state, double step, projection_band band) noexcept {
  const double previous = state.last - memory * state.prior;
  const double displacement = step + memory * state.last;

  // the filtered sequence obeys the same sinusoidal recurrence
  // (x[n] + x[n-2])/2 = cos(w) x[n-1]. undo the filter to predict
  // the next increment in the original clock.
  const double middle = .5 * (displacement + state.prior);
  const double prior = state.power;
  const double cross = state.adjacent;
  state.adjacent = .5 * cross + state.last * displacement;
  state.power = state.power * .5 + state.last * state.last;
  state.total = state.total * .5 + middle * middle;

  // average the two adjacent products to get the product with middle.
  // keeping them separate also lets us measure a change in depth.
  const double product = .5 * (cross + state.adjacent);
  const double power = state.power + 1.e-20;
  const double cosine = std::clamp(product / power, -cosine_limit, 1.);
  double error = state.total - cosine * (2 * product - cosine * state.power);

  // peak acceleration is independent of this cycle's angle. a straight
  // tangent suffices until its drift across the window reaches 1/32 turn.
  const double sum = step + previous;
  const double change = step - previous;
  const double acceleration =
      std::sqrt(change * change + (1 - cosine) / (1 + cosine) * sum * sum);

  bool needed = .5 * radius * radius * acceleration * band.partials > 1. / 32;
  const bool sharp = needed && !band.step;

  // a depth sweep or a detuned pair can change level within the window.
  // a local gain r per sample gives middle = r cos(w) x[n-1] + d x[n-2],
  // where d = (1-r*r)/2. skip roundoff and clearly non-tonal inputs.
  double factor = cosine, lag = 1;
  const double noise = power * 1.e-10 + 1.e-14;
  if ((cosine < .9 || sharp) && error > noise && error < .01 * power) {
    // fit only the part of x[n-2] independent of x[n-1]. recover its
    // product with middle from the difference of the endpoint powers.
    const double current = .5 * state.power + displacement * displacement;
    const double overlap = cross / power;
    const double variance = prior - cross * overlap;
    const double residual = state.total + .25 * (prior - current) - cosine * cross;

    // a slow turn can hide two crossings of a jump. keep the depth
    // estimate there. smooth cycles can fade it in with driver speed.
    const double mix = sharp ? 1. : signal::smoothstep(signal::unit(10 * (.9 - cosine)));
    const double d = std::clamp(mix * residual / std::max(variance, 1.e-15), -.04, .04);
    const double fitted = cosine - d * overlap;
    const double square = 1 - 2 * d;

    // keep the same margin from nyquist as the steady fit.
    const double limit = fitted > 0 && sharp ? 1. : cosine_limit;
    if (fitted * fitted < limit * limit * square) {
      lag = square;
      factor = fitted;
      error -= d * (2 * residual - d * variance);
    }
  }
  const double next = (2 * factor - memory) * displacement - lag * state.last;
  const double curvature = next - lag * step;
  state.prior = state.last;
  state.last = displacement;

  // compare the error to curvature. leave room for rounding in
  // the incoming float samples near a slow turn.
  const double reference = (1 - cosine) * (1 - cosine) * power;
  const double miss = std::max(0., error) / (reference + 1e-8);
  constexpr double lock = 1e-5, release = 1e-3;
  const double confidence = signal::unit((release - miss) / (release - lock));

  // a smooth cycle can run directly until its highest partial and
  // sidebands reach nyquist. allow a little room for a moving band.
  if (needed && band.step > 0) {
    const double chord = std::sqrt(2 - 2 * cosine);
    const double velocity = acceleration / std::max(chord, 1.e-12);
    const double speed = band.partials > 1 ? 1.1 * velocity : 2 * velocity;
    const double high = (band.step + speed) * band.partials + 4 * chord / signal::tau;
    needed = high > (state.fill && band.partials > 1 ? .4 : .45);
  }
  return {factor, lag, curvature, confidence, needed};
}

// At each tap the weights for all four arcs are consecutive. Read
// the history once for the endpoints and midpoints of the interval.
constexpr unsigned spacing = 2 * phase_projection::divisions;
constexpr unsigned phases = sinc::resolution / spacing;
static_assert(phases * spacing == sinc::resolution);
const auto delays = [] {
  std::array<std::array<float, (2 * sinc::lobes + 2) * spacing>, phases> bank{};
  for (unsigned i = 0; i < phases; ++i) {
    const double centre =
        sinc::lobes + double(spacing - 1) / spacing + double(i) / sinc::resolution;
    for (unsigned j = 0; j < bank[i].size(); ++j) {
      const double x = double(j) / spacing - centre;
      if (std::abs(x) < sinc::lobes) {
        bank[i][j] = float(sinc::weight(x, 1.));
      }
    }
  }
  return bank;
}();

template <unsigned n>
auto interpolate(const phase_projection::periodic_driver& driver, double ago) noexcept {
  static_assert(n == 1 || n == spacing + 1);
  const auto ticks = unsigned(ago * sinc::resolution + .5);
  const auto first = ticks / sinc::resolution - sinc::lobes;
  const auto& row = delays[ticks % phases];
  // Each later point looks a fraction of a sample less far back.
  const auto offset = spacing - 1 - (ticks / phases) % spacing;
  std::array<float, n> values{};
  for (unsigned j = 0; j <= 2 * sinc::lobes; ++j) {
    const float sample =
        driver.history[(driver.cursor - first - j) & (driver.history.size() - 1)];
    for (unsigned k = 0; k < n; ++k) {
      values[k] += sample * row[j * spacing + offset + k];
    }
  }
  return values;
}
} // namespace

auto phase_projection::periodic_driver::predict(double sample, double speed) noexcept
    -> forecast {
  const double change = speed - previous;
  previous = speed;
  // Require a whole period in memory and room for a second harmonic.
  if (!(speed > 1. / (history.size() - sinc::lobes - 1) && speed < .25)) {
    count = 0;
    return {};
  }
  history[++cursor & (history.size() - 1)] = float(sample);
  if (count < history.size()) {
    ++count;
  }

  // Go back enough turns to interpolate the entire incoming interval.
  // A linear pitch glide changes the period at both ends of that delay.
  const double delay = std::ceil((radius + sinc::lobes + 1) * speed) / speed;
  const double slope = delay * change / speed;
  const double now = delay + .5 * (delay + 1) * slope;
  const double next = now - (radius - .5) * slope;
  if (count <= std::max(now, next) + sinc::lobes || now < sinc::lobes ||
      next < radius + sinc::lobes) {
    error = power = 0;
    return {};
  }

  // The clock is only a hint. Fade out between 0.5% and 1.5% RMS error
  // when the actual driver drifts away from its previous cycle.
  const double miss = sample - interpolate<1>(*this, now)[0];
  power = .97 * power + sample * sample;
  error = .97 * error + miss * miss;
  constexpr double lock = .005 * .005, release = .015 * .015;
  if (power < 1.e-9 || error >= release * power) {
    return {};
  }
  return {next, signal::smoothstep(signal::unit((release - error / power) / (release - lock)))};
}

void projected_cycle::frame::sinusoid(
    double step, double factor, double lag, double curvature
) noexcept {
  // only predict the next interval entering the filter. its phase is
  // relative to the sample's actual clock, which is never advanced here.
  double a = -step, b = 0;
  for (unsigned i = 0; i < radius; ++i) {
    const double next = 2 * factor * b - lag * a + curvature;
    a = b;
    b = next;
  }

  // halve the interval of the same recurrence. lag is r squared,
  // so the half-angle identity gives the new r cos(w) directly.
  const auto halve = [&] {
    if (lag != 1.) {
      lag = std::sqrt(lag);
    }
    factor = std::sqrt(.5 * (lag + factor));
    curvature /= 1 + lag + 2 * factor;
  };
  points.front() = a;
  points.back() = b;
  for (unsigned n = divisions; n > 1; n /= 2) {
    halve();
    for (unsigned j = 0; j < divisions; j += n) {
      points[j + n / 2] = (lag * points[j] + points[j + n] - curvature) * (.5 / factor);
    }
  }

  // each quadratic agrees at both ends and at its midpoint.
  halve();
  const double scale = 2 / factor;
  for (unsigned j = 0; j < divisions; ++j) {
    const double x = points[j], y = points[j + 1];
    const double bend = ((factor - lag) * x + (factor - 1) * y + curvature) * scale;
    bends[j] = bend;
  }
}

void projected_cycle::frame::repeat(
    const phase_projection::periodic_driver& driver, double delay, double level, double sample
) noexcept {
  const double ago = delay - (radius - 1);
  const auto wave = interpolate<2 * divisions + 1>(driver, ago);
  points[0] = level * wave[0] - sample;
  for (unsigned j = 0; j < divisions; ++j) {
    const double centre = level * wave[2 * j + 1] - sample;
    points[j + 1] = level * wave[2 * j + 2] - sample;
    bends[j] = 2 * (points[j] + points[j + 1] - 2 * centre);
  }
}

void projected_cycle::frame::trace(
    phase_projection& state,
    double step,
    projection_band band,
    const source_input* input,
    unsigned i,
    double ahead
) noexcept {
  const double prior = state.prior;
  auto [factor, lag, curvature, confidence, needed] = fit(state, step, band);
  // Try a repeating waveform only when a single sinusoid does not fit.
  // Track the shape independently of the wire's changing depth.
  phase_projection::periodic_driver::forecast cycle;
  if (confidence < 1 && input && input->phase_driver && input->phase_depth(i)) {
    cycle = state.driver.predict(
        input->phase[i] / input->phase_depth(i), input->phase_driver->step[i]
    );
  } else {
    state.driver.count = 0;
  }
  if (state.driver.locked && !cycle.delay && confidence < 1) {
    state.fill = 0;
  }
  state.driver.locked = cycle.delay != 0;
  const bool starting = !state.fill;
  integrated = false;
  low_order.active = mid_order.active = high_order.active = false;

  // prime a full window, then crossfade within one more radius.
  // if the trajectory breaks abruptly, discard its estimate immediately.
  if (cycle.delay || (needed && confidence >= 1)) {
    state.fill = std::min(state.fill + 1, taps + radius);
  } else if (state.fill) {
    --state.fill;
  }
  active = state.fill > 0;
  mix = signal::smoothstep(signal::unit((double(state.fill) - taps) / radius)) *
        (cycle.delay ? cycle.confidence : confidence);
  if (!active) {
    return;
  }

  low = std::numeric_limits<double>::infinity();
  high = -low;

  if (cycle.delay) {
    repeat(state.driver, cycle.delay, input->phase_depth(i + ahead), input->phase[i]);
  } else {
    sinusoid(step, factor, lag, curvature);
  }

  for (unsigned j = 0; j < divisions; ++j) {
    const double x = points[j], y = points[j + 1], bend = bends[j];
    // the velocity on a quadratic arc reaches its extrema at the ends.
    const double centre = divisions * (y - x);
    const double spread = divisions * std::abs(bend);
    low = std::min(low, centre - spread);
    high = std::max(high, centre + spread);

    // a monotone piece may not span two resets. reserve half a turn per
    // sample for the member's own pitch.
    if (std::abs(y - x) + .25 * std::abs(bend) > 1 - .5 / divisions) {
      active = false;
      mix = 0;
      state.fill = 0;
      return;
    }
  }
  if (band.sampled) {
    measure(state, prior, starting);
  }
  audio = {};
  side = {};
}

void projected_cycle::frame::measure(
    phase_projection& state, double oldest, bool starting
) noexcept {
  // changing sample density is audible if the short fit chatters near
  // a reversal. average the same recurrence over a longer window.
  const auto last = state.last;
  const auto prior = state.prior;
  auto& sweep = state.sweep;
  if (starting) {
    sweep = {};
  } else {
    constexpr double keep = 63. / 64;
    const double middle = .5 * (oldest + last);
    sweep.power = keep * sweep.power + prior * prior;
    sweep.curvature = keep * sweep.curvature + prior * (prior - middle);
  }

  // d = 1 - cos(w). undo the one-pole's power gain after differencing,
  // so a quiet, slow turn doesn't amplify rounding in the phase offsets.
  const double d =
      std::clamp(sweep.curvature / (sweep.power + 1.e-20), 1.e-12, 1. + cosine_limit);
  const double sum = last + prior;
  const double change = last - prior;
  const double power = change * change + d / (2 - d) * sum * sum;
  const double inverse = (1 - memory) * (1 - memory) + 2 * memory * d;
  const double square = power * inverse;
  acceleration = std::sqrt(square);
  velocity = std::max({std::sqrt(square / (2 * d)), -low, high});
}

projected_cycle::frame::weights projected_cycle::frame::sampling(
    double rate, double slip, double upper
) const noexcept {
  if (!velocity) {
    return {.arcs = 1.};
  }

  // use the peak over the modulation cycle to keep the rule stable on
  // reversals. include the predicted drift across the window in turns.
  const double carrier = std::max(std::abs(rate), std::abs(rate + slip));
  const double peak = (carrier + velocity) * upper;
  const double drift = .5 * radius * radius * acceleration * upper;

  // leave extra room for the sidebands of a fast driver.
  const double sweep = peak * peak + 1.25 * drift * drift;

  // keep a small overlap at each change of order. a slow reversal
  // can otherwise make the frequency estimate chatter across the boundary.
  const auto transition = [sweep](double turns) {
    return signal::unit(.5 + 8 * (sweep - turns * turns));
  };
  const double middle = transition(1.15);
  if (middle < 1) {
    return {.narrow = 1 - middle, .wide = middle};
  }

  const double outer = transition(1.5);
  if (outer < 1) {
    return {.wide = 1 - outer, .broad = outer};
  }

  // the side clock adds a nonnegative slip to the same phase path.
  // fade into adaptive arcs near the seven-point limit. only the fast
  // part of a sweep should have to pay for both rules.
  constexpr double limit = 2.75;
  const double speed = std::max(std::abs(rate + low), std::abs(rate + slip + high));
  const double travel = speed * upper;
  const double room = limit * limit - drift * drift;
  const double weight = signal::unit((room - travel * travel) / (.25 * limit));
  return {.broad = weight, .arcs = 1. - weight};
}

void projected_cycle::prepare(
    phase_projection& state,
    std::span<const phase_motion> motion,
    projection_band band,
    bool split,
    const source_input* input
) noexcept {
  enabled = false;
  if (motion.empty()) {
    if (state.power || state.fill || state.last || state.driver.count) {
      state = {};
    }
    return;
  }
  if (state.split != split) {
    state.detail = {};
    state.split = split;
  }
  for (unsigned i = 0; i < motion.size(); ++i) {
    frames[i].trace(state, motion[i].increment, band, input, i, lookahead(i));
    if (split && frames[i].active) {
      frames[i].detail = {};
      frames[i].detail_side = {};
    }
    enabled |= frames[i].active;
  }

  if (enabled) {
    full.start(state.full, motion.size());
    if (split) {
      detail.start(state.detail, motion.size());
    }
  }
}

void projected_cycle::stream::start(const phase_projection::tail& tail, unsigned n) noexcept {
  const auto prime = [&](trail& work, const auto& history) {
    std::copy(history.begin(), history.end(), work.begin());
    std::fill_n(work.begin() + taps, n, 0.);
  };
  prime(audio, tail.audio);
  prime(side, tail.side);
}

// within a quarter-sample arc the phase is a quadratic in u. integrate
// the waveform against 1 and (2u-1) so we preserve both area and timing.
struct projected_cycle::arc : phase_arc {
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
    const auto [width, reset, split, slope, bow] = edges;

    // extend the initial line across the arc. each edge adds a step
    // and a change of slope from the crossing to the end.
    const double p = signal::fraction(left);
    const double z = width + (std::floor(left - width) - std::floor(left));
    const auto [rise, offset] = edges.line(z);
    const double travel = right - left;
    const double centre = p - .5 + .5 * travel;
    const double mean = centre - bend / 6;
    moment out{rise * mean + offset, rise * travel / 6};

    if (bow) {
      // exact moments of the parabola along this quadratic phase arc.
      const double variance = travel * travel / 12 + bend * bend / 180;
      out.area += bow * (mean * mean + variance - 1. / 12);
      out.tilt += bow * travel * (centre - bend / 10) / 3;
    }

    crosses(width, [&](double t, double direction, double speed, bool second) {
      const double tail = 1 - t;
      const double jump = direction * (second ? split : reset) * tail;
      const double change = (second ? -slope : edges.reset_slope()) * tail * tail;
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

double projected_cycle::voice::linear(
    unsigned i, double p, double rate, double weight, cycle_edges edges
) const noexcept {
  return add(i, p, rate, weight, [&](phase_arc path) { return arc{path}.linear(edges); });
}

double projected_cycle::voice::piecewise(
    unsigned i, double p, double rate, double weight, std::span<const cycle_corner> corners
) const noexcept {
  return add(i, p, rate, weight, [&](phase_arc path) {
    const arc a{path};
    moment out{};
    // each corner and its compensating slope at reset define one
    // zero-mean two-segment cycle. their moments add in any order.
    for (const auto& corner : corners) {
      const auto piece = a.linear({corner.phase, 0, corner.jump, -corner.slope});
      out.area += piece.area;
      out.tilt += piece.tilt;
    }
    return out;
  });
}

double projected_cycle::voice::curved(
    unsigned i, double p, double rate, double weight, const cycle_bend& shape, bool fold
) const noexcept {
  return add(i, p, rate, weight, [&](phase_arc path) {
    const arc a{path};
    return fold ? a.curved<true>(shape) : a.curved<false>(shape);
  });
}

namespace {

double low_pass(double position) noexcept {
  const double t = signal::pi * position;
  const double window = .5 + .5 * std::cos(t / radius);
  return window * std::sin(t) / t;
}

} // namespace

// the quarter points form a uniform double-rate grid. their first
// sampling image is at two turns. the denser rules also integrate
// cos(pi * k * (t - .5)) for k = 1..n-1.
// weight the points with the same windowed sinc as the arc moments.
template <unsigned n>
projected_cycle::quadrature<n>::quadrature(half times, half weights) noexcept {
  points weight;
  double centre = 1;
  for (unsigned k = 0; k < n / 2; ++k) {
    time[k] = times[k];
    time[n - 1 - k] = 1 - times[k];
    weight[k] = weight[n - 1 - k] = weights[k];
    centre -= 2 * weights[k];
  }
  if constexpr (n % 2) {
    time[n / 2] = .5;
    weight[n / 2] = centre;
  }

  double total = 0;
  for (unsigned k = 0; k < n; ++k) {
    const double x = radius - 1 + time[k];
    for (unsigned j = 0; j < taps; ++j) {
      const double h = weight[k] * low_pass(x - j);
      filter[k][j] = h;
      total += h;
    }
  }
  for (auto& row : filter) {
    for (auto& h : row) {
      h /= total;
    }
  }
}

const projected_cycle::quadrature<2> projected_cycle::narrow{{.25}, {.5}};

const projected_cycle::quadrature<4> projected_cycle::wide{
    {.07812912206788708, .3406188424118115}, {.18969040311541155, .31030959688458853}
};

const projected_cycle::quadrature<7> projected_cycle::broad{
    {.030160226378020294, .14456500421200513, .3113957936014086},
    {.07547687326061354, .14672636614999787, .1818477494666927}
};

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
        const double h = low_pass(x - j);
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

void projected_cycle::project(trail& work, unsigned i, const interval& source) noexcept {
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

void projected_cycle::finish(
    phase_projection& state, source_output& out, unsigned n, const source_input& input
) noexcept {
  // the filter is linear. mix the stack at each quadrature point first.
  for (unsigned i = 0; i < n; ++i) {
    const auto& point = frames[i];
    const auto mix = [&](const auto& rule, const auto& bus) {
      if (!bus.active) {
        return;
      }
      rule.project(full, i, bus.full, out.stereo);
      if (state.split && i >= detail_start) {
        rule.project(detail, i, bus.detail, out.stereo);
      }
    };
    mix(narrow, point.low_order);
    mix(wide, point.mid_order);
    mix(broad, point.high_order);
  }

  const auto filter_channel = [&](trail& work, auto& tail, auto& samples, auto channel) {
    for (unsigned i = 0; i < n; ++i) {
      const auto& point = frames[i];
      if (point.integrated) {
        project(work, i, point.*channel);
      }
      samples[i] += float(work[i] * point.mix * input.ring[i]);
    }
    std::copy_n(work.begin() + n, taps, tail.begin());
  };

  const auto render = [&](stream& work,
                          phase_projection::tail& tail,
                          sample_block& mid,
                          sample_block& side,
                          interval frame::* sum,
                          interval frame::* difference) {
    filter_channel(work.audio, tail.audio, mid, sum);
    if (out.stereo) {
      filter_channel(work.side, tail.side, side, difference);
    } else {
      tail.side = {};
    }
  };
  render(full, state.full, out.audio, out.side, &frame::audio, &frame::side);
  if (state.split) {
    render(
        detail, state.detail, out.detail, out.detail_side, &frame::detail, &frame::detail_side
    );
  }
}

} // namespace knf::dsp
