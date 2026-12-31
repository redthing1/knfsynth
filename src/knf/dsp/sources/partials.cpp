#include "knf/dsp/air.hpp"
#include "knf/dsp/sources/partial_region.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/spectrum.hpp"

namespace knf::dsp {
namespace {
struct frame_pair {
  const partial_bank::point* a;
  const partial_bank::point* b;
  double lo, hi, mix;

  coefficient read(unsigned i) const noexcept {
    return blend(a->levels[i], a->phases[i], b->levels[i], b->phases[i], mix);
  }
};

frame_pair bracket(const partial_bank& bank, double t) noexcept {
  const auto& points = bank.points;
  if (points.size() == 1) {
    return {&points.front(), &points.front(), 0, 1, 0};
  }
  if (t < points.front().at) {
    return {&points.front(), &points.front(), 0, points.front().at, 0};
  }
  if (t > points.back().at) {
    return {&points.back(), &points.back(), points.back().at, 1, 0};
  }

  unsigned right = 1;
  while (right + 1 < points.size() && t > points[right].at) {
    ++right;
  }
  const auto &a = points[right - 1], &b = points[right];
  return {&a, &b, a.at, b.at, (t - a.at) / (b.at - a.at)};
}

// stop only at a turn, a wrap or the end of a one-shot. a hand can
// cross many frames during a single tick without restarting the bank.
unsigned segment(
    double clock, double pos, double cursor, double step, unsigned remaining
) noexcept {
  if (clock == 3) {
    return remaining;
  }
  double distance = 1 - pos;
  if (clock == 1 || clock == 2) {
    const double phase = clock == 1 ? cursor : signal::fraction(pos);
    distance = step > 0 ? 1 - phase : -phase;
  } else if (distance * step <= 0) {
    return remaining;
  }

  const double length = distance / step;
  return unsigned(std::clamp(std::floor(length - 1e-9), 1., double(remaining)));
}

// one complex rotation advances the pitch and its exponential decay.
// scan motion, pitch and the split remain independent of the host buffer.
struct partial {
  double real, imag, dr, di;
  double x, y, dx, dy;
  double mix, delta;
  bool selected;
  ramp side;

  double advance(coefficient z) noexcept {
    const double value = (x * z.real - y * z.imag) * mix;
    const double previous = x;
    x = dx * x - dy * y;
    y = dx * y + dy * previous;
    mix += delta;
    return value;
  }

  void mix_into(source_output& output, unsigned i, double value, bool preview) const noexcept {
    output.audio[i] += value;
    if (selected) {
      // only the selected contribution adds width. the mono sum and
      // every modulation destination keep the original centre signal.
      output.detail[i] += value;
      if (output.stereo) {
        const double width = value * side(i);
        output.side[i] += width;
        if (preview) {
          output.preview_side[i] += width;
        }
      }
    }
    if (preview) {
      output.preview[i] += value;
    }
  }

  coefficient next_level() noexcept {
    const coefficient value{real, imag};
    real += dr;
    imag += di;
    return value;
  }
};

struct segment_clock {
  double age_ms;
  double ms_per_sample;
};

struct harmonic {
  coefficient first, last;
  double ring;
  ramp selection, side;
  bool preview;

  double start(
      partial& tone, double step, double phase, segment_clock clock, double gain, bool selected
  ) const noexcept {
    const double mix = selected ? selection.start : 1 - selection.start;
    if (!(mix || selection.step) || step >= .49) {
      return 0;
    }

    double level = gain * signal::unit((.49 - step) * 22);
    double retain = 1;
    if (ring) {
      // stop far below the noise floor, well before denormal arithmetic.
      if (clock.age_ms >= 5 * ring) {
        return 0;
      }
      level *= retention(clock.age_ms, ring);
      retain = retention(clock.ms_per_sample, ring);
    }

    tone.x = std::cos(phase * signal::tau);
    tone.y = std::sin(phase * signal::tau);
    tone.dx = retain * std::cos(step * signal::tau);
    tone.dy = retain * std::sin(step * signal::tau);
    tone.mix = mix;
    tone.delta = selected ? selection.step : -selection.step;
    tone.selected = selected;
    tone.side = side;
    return level;
  }
};

struct partial_path {
  const partial_bank& bank;
  unsigned index;
  ramp cursor;
  ramp depth;

  double at(unsigned i) const noexcept {
    return staggered(cursor(i), depth(i));
  }

  // both inputs are linear ramps. advancing the resulting cubic needs
  // just three additions per sample, even during live modulation.
  struct motion {
    double position, step, second, third;

    void advance() noexcept {
      position += step;
      step += second;
      second += third;
    }
  };

  motion start() const noexcept {
    const double t = at(0), next = at(1);
    const double step = next - t;
    return {t, step, (at(2) - next) - step, -6 * cursor.step * cursor.step * depth.step};
  }
};

// interleave independent rotations. each addition still rounds to float in order.
class partial_sum {
  source_output& output;
  const spectral_air& air;
  unsigned first, length;
  std::array<partial, 2> pair;
  unsigned count{};

  void run(auto tones) noexcept {
    for (unsigned i = first; i < first + length; ++i) {
      for (auto& tone : tones) {
        const double value = tone.advance(tone.next_level());
        tone.mix_into(output, i, value, false);
      }
    }
    count = 0;
  }

  // both a seek and a stagger can cross several frames in one segment.
  // change the complex slope without disturbing the running rotation.
  void follow(const partial_path& path, double level, auto emit) noexcept {
    auto motion = path.start();
    for (unsigned i = 0; i < length;) {
      const auto frame = bracket(path.bank, motion.position);
      const auto read = [&](const partial_bank::point& p) {
        return polar(level * p.levels[path.index], p.phases[path.index]);
      };
      const auto a = read(*frame.a), b = read(*frame.b);
      const double scale = frame.a == frame.b ? 0 : 1 / (frame.hi - frame.lo);
      const double dr = scale * (b.real - a.real), di = scale * (b.imag - a.imag);

      do {
        const double x = motion.position - frame.lo;
        emit(first + i, {a.real + dr * x, a.imag + di * x});
        motion.advance();
        ++i;
      } while (i < length && motion.position >= frame.lo && motion.position <= frame.hi);
    }
  }

public:
  partial_sum(source_output& out, const spectral_air& texture, unsigned from, unsigned n)
      : output(out), air(texture), first(from), length(n) {}

  void add(
      const harmonic& h,
      unsigned index,
      double step,
      double& phase,
      segment_clock time,
      double level,
      bool selected,
      const partial_path* path
  ) noexcept {
    const double start = phase;
    // both clocks advance even when this end of a moving split is silent.
    phase = signal::fraction(start + step * length);
    if (!path && !(h.first.real || h.first.imag || h.last.real || h.last.imag)) {
      return;
    }
    auto& tone = pair[count];
    const double gain = h.start(tone, step, start, time, level, selected);
    if (!gain) {
      return;
    }
    if (!path) {
      tone.real = h.first.real * gain;
      tone.imag = h.first.imag * gain;
      tone.dr = (h.last.real * gain - tone.real) / length;
      tone.di = (h.last.imag * gain - tone.imag) / length;
    }

    const auto render = [&](auto shape) {
      finish();
      const auto emit = [&](unsigned i, coefficient z) {
        const double value = tone.advance(shape(i, z));
        tone.mix_into(output, i, value, h.preview);
      };
      if (path) {
        return follow(*path, gain, emit);
      }
      for (unsigned i = first; i < first + length; ++i) {
        emit(i, tone.next_level());
      }
    };
    if (selected && air.active()) {
      return render(air.band(index, first, step));
    }
    if (path || h.preview) {
      return render([](unsigned, coefficient z) { return z; });
    }
    ++count;
    if (count == pair.size()) {
      run(std::span(pair));
    }
  }

  void finish() noexcept {
    if (count) {
      run(std::span(pair).first<1>());
    }
  }
};

struct component_step {
  double frequency;
  ramp weight;
  ramp stagger;
  ramp side;
};
} // namespace

double partial_source::render(
    const control_values& m,
    const partial_bank& bank,
    const render_slice& slice,
    source_output& out,
    unsigned outlet
) noexcept {
  const partial_region region(m, slice.hz, bank.group, bank.points.size() > 1);
  const auto count = bank.group.size();

  // a group edit can arrive on the last sample of a control tick.
  // limit it to one full sweep per tick, including host buffer splits.
  const auto move = [&](double& current, double target, double span) {
    if (slice.elapsed) {
      const double reach = span * (slice.frames + slice.remaining) / quantum;
      target = std::clamp(target, current - reach, current + reach);
    }
    return slice.ramp_to(current, target);
  };

  if (air.mix < 0) {
    air.mix = m.air();
  }
  const spectral_air texture(
      air, move(air.mix, m.air(), 100), m.air_width(), slice.rate, slice.frames
  );

  out.stereo = false;
  std::array<component_step, partial_bank::capacity> steps;
  for (unsigned i = 0; i < count; ++i) {
    const auto harmonic = region.harmonic(i, bank.offsets[i]);
    const auto [weight, depth, pan] = region.member(i, harmonic);
    const double side = -.01 * pan;
    auto& component = components[i];
    if (component.weight < 0) {
      component.weight = weight;
      component.stagger = depth;
      component.side = side;
    }

    ramp balance;
    if (component.side || side) {
      out.stereo |= component.weight || weight;
      balance = move(component.side, side, 2);
    }

    // changing the group boundary also moves the controls of its neighbours.
    steps[i] = {
        region.fundamental * harmonic / slice.rate,
        move(component.weight, weight, 1),
        move(component.stagger, depth, 2),
        balance
    };
  }

  // scale the rate at which the group rings down. a length change on
  // a held note should never bring back energy lost before the gesture.
  const double ms = 1000. / (slice.rate * slice.duration);
  const bool fresh = std::abs(slice.age_ms - play.expected) > .1;
  if (fresh) {
    age = slice.age_ms / slice.duration;
    selected_age = age / m.life();
  }
  const double speed = std::pow(slice.hz / signal::hz(m.root()), m.follow() * .01);
  const double scan = play.begin_scan(slice, m, speed);

  // ramp only the change in offset. the running clock keeps its phase.
  const double target = m.seek() * .01;
  if (fresh) {
    seek = target;
  }
  const auto offset = slice.ramp_to(seek, target);
  const double travel = (m.clock() == 3 ? 0 : scan) + offset.step;
  const bool moving = bank.points.size() > 1 && travel != 0;
  double cursor = signal::scan_position(m, play.position, offset.start);
  auto left = bracket(bank, cursor);
  std::fill_n(out.audio.begin(), slice.frames, 0);
  std::fill_n(out.detail.begin(), slice.frames, 0);
  if (out.stereo) {
    std::fill_n(out.side.begin(), slice.frames, 0);
  }
  if (out.monitor == source_tap::preview) {
    std::fill_n(out.preview.begin(), slice.frames, 0);
    if (out.stereo) {
      std::fill_n(out.preview_side.begin(), slice.frames, 0);
    }
  }

  for (unsigned start = 0; start < slice.frames;) {
    const double pos = play.position + offset(start);
    const unsigned remaining = slice.frames - start;
    const unsigned length =
        moving ? segment(m.clock(), pos, cursor, travel, remaining) : remaining;

    const double from = cursor;
    play.advance(scan * length);
    const double at = length == remaining ? seek : offset(start + length);
    cursor = signal::scan_position(m, play.position, at);
    const auto right = moving ? bracket(bank, cursor) : left;
    const bool crossing = length > 1 && (cursor < left.lo || cursor > left.hi);

    const segment_clock plain{age, ms}, selected{selected_age, ms / m.life()};
    const ramp cursor_step{from, (cursor - from) / length};
    partial_sum sum(out, texture, start, length);
    for (unsigned i = 0; i < count; ++i) {
      auto& phase = components[i];
      const auto& [step, weight, depth, side] = steps[i];
      const bool shifted = (depth.start || depth.step) && (weight.start || weight.step);
      const double decay = bank.rings.empty() ? 0 : bank.rings[i];
      harmonic wave{{}, {}, decay, {weight(start), weight.step}, side, outlet == i + 2};
      if (!crossing && (!shifted || weight.start != 1 || weight.step)) {
        wave.first = left.read(i);
        wave.last = moving ? right.read(i) : wave.first;
      }

      const partial_path dry{bank, i, cursor_step, {}};
      sum.add(wave, i, step, phase.plain, plain, 1, false, crossing ? &dry : nullptr);

      const partial_path path{bank, i, cursor_step, {depth(start), depth.step}};
      const bool follow = crossing || (shifted && (cursor_step.step || depth.step));
      if (shifted && !follow) {
        wave.first = wave.last = bracket(bank, path.at(0)).read(i);
      }
      sum.add(
          wave,
          i,
          step * region.transpose,
          phase.selected,
          selected,
          region.strength,
          true,
          follow ? &path : nullptr
      );
    }
    sum.finish();
    age += length * plain.ms_per_sample;
    selected_age += length * selected.ms_per_sample;
    left = right;
    start += length;
  }
  if (out.stereo) {
    std::copy_n(out.side.begin(), slice.frames, out.detail_side.begin());
  }
  return cursor;
}

} // namespace knf::dsp
