#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/spectrum.hpp"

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

namespace {
using spectrum_data = std::array<coefficient, partial_bank::capacity>;

void spectrum(const partial_bank& bank, double t, spectrum_data& out) noexcept {
  const auto& points = bank.points;
  unsigned right = 0;
  while (right + 1 < points.size() && t > points[right].at) {
    ++right;
  }

  const auto& a = points[right ? right - 1 : 0];
  const auto& b = points[right];
  const double u = right ? signal::unit((t - a.at) / (b.at - a.at)) : 0;
  for (unsigned i = 0; i < a.levels.size(); ++i) {
    out[i] = blend(a.levels[i], a.phases[i], b.levels[i], b.phases[i], u);
  }
}

// stop at the next corner. In particular, never interpolate across a wrap.
unsigned segment(
    const control_values& m,
    const partial_bank& bank,
    double cycles,
    double step,
    unsigned remaining
) noexcept {
  const auto& points = bank.points;
  if (points.size() == 1 || m.clock() == 3) {
    return remaining;
  }
  const double pos = cycles + m.seek() * .01;
  if (m.clock() == 0 && pos >= 1) {
    return remaining;
  }

  const double x = signal::scan_position(m, cycles);
  const bool back = m.clock() == 2 && signal::fraction(pos * .5) >= .5;
  double next = back ? 0 : 1;
  if (back) {
    for (auto i = points.rbegin(); i != points.rend(); ++i) {
      if (i->at < x) {
        next = i->at;
        break;
      }
    }
  } else {
    for (const auto& p : points) {
      if (p.at > x) {
        next = p.at;
        break;
      }
    }
  }

  const double length = std::abs(x - next) / step;
  return unsigned(std::clamp(std::floor(length - 1e-9), 1., double(remaining)));
}

// a complex rotation advances one partial without a sine and cosine per sample.
struct partial {
  double real, imag, dr, di;
  double x, y, dx, dy;
  bool upper;

  bool begin(
      double step,
      double phase,
      double scale,
      coefficient first,
      coefficient last,
      unsigned length,
      bool selected
  ) noexcept {
    real = first.real * scale;
    imag = first.imag * scale;
    dr = (last.real * scale - real) / length;
    di = (last.imag * scale - imag) / length;
    if (!(real || imag || dr || di)) {
      return false;
    }

    dx = std::cos(step * signal::tau);
    dy = std::sin(step * signal::tau);
    x = std::cos(phase * signal::tau);
    y = std::sin(phase * signal::tau);
    upper = selected;
    return true;
  }

  double next() noexcept {
    const double value = x * real - y * imag;
    const double previous = x;
    x = dx * x - dy * y;
    y = dx * y + dy * previous;
    real += dr;
    imag += di;
    return value;
  }
};

void sum_partials(auto partials, source_output& out, unsigned start, unsigned length) noexcept {
  for (unsigned i = start; i < start + length; ++i) {
    for (auto& partial : partials) {
      const double value = partial.next();
      out.audio[i] += value;
      if (partial.upper) {
        out.detail[i] += value;
      }
    }
  }
}
} // namespace

double partial_source::render(
    const control_values& m,
    const partial_bank& bank,
    const render_slice& slice,
    source_output& out
) noexcept {
  using namespace signal;
  const double speed = std::pow(slice.hz / hz(m.root()), m.follow() * .01);
  const double step = play.begin_scan(slice, m, speed);

  const bool moving = bank.points.size() > 1 && m.clock() != 3;
  const double part = gain(m.gain());
  std::fill_n(out.audio.begin(), slice.frames, 0);
  std::fill_n(out.detail.begin(), slice.frames, 0);

  std::array<double, partial_bank::capacity> rates;
  const auto count = bank.group.size();
  for (unsigned i = 0; i < count; ++i) {
    const double ratio = partial_ratio(m, i, bank.offsets[i], bank.group[i]);
    rates[i] = slice.hz * ratio / slice.rate;
  }

  spectrum_data left, right;
  double cursor = scan_position(m, play.position);
  spectrum(bank, cursor, left);

  for (unsigned start = 0; start < slice.frames;) {
    const unsigned length = segment(m, bank, play.position, step, slice.frames - start);
    play.advance(step * length);
    cursor = scan_position(m, play.position);
    if (moving) {
      spectrum(bank, cursor, right);
    }

    // interleave two independent rotations. each addition still rounds to float in order.
    std::array<partial, 2> pair;
    unsigned active = 0;
    for (unsigned i = 0; i < count; ++i) {
      const double increment = rates[i];
      const double phase = cycles[i];
      cycles[i] = fraction(phase + increment * length);
      if (increment >= .49) {
        continue;
      }

      const bool upper = bank.group[i];
      const double scale = unit((.49 - increment) * 22) * (upper ? part : 1);
      const auto last = moving ? right[i] : left[i];
      if (!pair[active].begin(increment, phase, scale, left[i], last, length, upper)) {
        continue;
      }

      ++active;
      if (active == pair.size()) {
        sum_partials(std::span(pair), out, start, length);
        active = 0;
      }
    }
    if (active) {
      sum_partials(std::span(pair).first<1>(), out, start, length);
    }

    if (moving) {
      std::copy_n(right.begin(), count, left.begin());
    }
    start += length;
  }
  return cursor;
}
} // namespace knf::dsp
