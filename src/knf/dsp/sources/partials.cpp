#include "knf/dsp/sources/partial_region.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/spectrum.hpp"

namespace knf::dsp {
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

// one complex rotation advances the pitch and its exponential decay.
// scan motion, pitch and the split remain independent of the host buffer.
struct partial {
  double real, imag, dr, di;
  double x, y, dx, dy;
  double mix, delta;
  bool selected;

  double next() noexcept {
    const double value = (x * real - y * imag) * mix;
    const double previous = x;
    x = dx * x - dy * y;
    y = dx * y + dy * previous;
    real += dr;
    imag += di;
    mix += delta;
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
  ramp selection;
  bool preview;

  bool start(
      partial& tone,
      unsigned length,
      double step,
      double phase,
      segment_clock clock,
      double gain,
      bool selected
  ) const noexcept {
    const double mix = selected ? selection.start : 1 - selection.start;
    if (!(mix || selection.step) || step >= .49 ||
        !(first.real || first.imag || last.real || last.imag)) {
      return false;
    }

    double level = gain * signal::unit((.49 - step) * 22);
    double retain = 1;
    if (ring) {
      // stop far below the noise floor, well before denormal arithmetic.
      if (clock.age_ms >= 5 * ring) {
        return false;
      }
      level *= retention(clock.age_ms, ring);
      retain = retention(clock.ms_per_sample, ring);
    }

    tone.x = std::cos(phase * signal::tau);
    tone.y = std::sin(phase * signal::tau);
    tone.dx = retain * std::cos(step * signal::tau);
    tone.dy = retain * std::sin(step * signal::tau);
    tone.real = first.real * level;
    tone.imag = first.imag * level;
    tone.dr = (last.real * level - tone.real) / length;
    tone.di = (last.imag * level - tone.imag) / length;
    tone.mix = mix;
    tone.delta = selected ? selection.step : -selection.step;
    tone.selected = selected;
    return true;
  }
};

// interleave independent rotations. each addition still rounds to float in order.
class partial_sum {
  source_output& output;
  unsigned first, length;
  std::array<partial, 2> pair;
  unsigned count{};

  void run(auto tones) noexcept {
    for (unsigned i = first; i < first + length; ++i) {
      for (auto& tone : tones) {
        const double value = tone.next();
        output.audio[i] += value;
        if (tone.selected) {
          output.detail[i] += value;
        }
      }
    }
    count = 0;
  }

public:
  partial_sum(source_output& out, unsigned from, unsigned n)
      : output(out), first(from), length(n) {}

  void add(
      const harmonic& h,
      double step,
      double& phase,
      segment_clock time,
      double level,
      bool selected
  ) noexcept {
    const double start = phase;
    // both clocks advance even when this end of a moving split is silent.
    phase = signal::fraction(start + step * length);
    if (h.start(pair[count], length, step, start, time, level, selected)) {
      if (h.preview) {
        // A moving group boundary can give one partial two audible components.
        auto tone = pair[count];
        for (unsigned i = first; i < first + length; ++i) {
          output.preview[i] += tone.next();
        }
      }
      ++count;
      if (count == pair.size()) {
        run(std::span(pair));
      }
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
};
} // namespace

double partial_source::render(
    const control_values& m,
    const partial_bank& bank,
    const render_slice& slice,
    source_output& out,
    unsigned outlet
) noexcept {
  out.monitor_detail = outlet == 1;
  out.monitor_preview = outlet > 1;
  if (out.monitor_preview) {
    std::fill_n(out.preview.begin(), slice.frames, 0);
  }
  const partial_region region(m, slice.hz);
  const auto count = bank.group.size();
  std::array<component_step, partial_bank::capacity> steps;
  for (unsigned i = 0; i < count; ++i) {
    const auto harmonic = region.harmonic(i, bank.offsets[i]);
    const double destination = bank.group[i] ? region.weight(harmonic) : 0;
    auto& weight = components[i].weight;
    if (weight < 0) {
      weight = destination;
    }
    steps[i] = {region.fundamental * harmonic / slice.rate, slice.ramp_to(weight, destination)};
  }

  // scale the rate at which the group rings down. a length change on
  // a held note should never bring back energy lost before the gesture.
  const double ms = 1000. / (slice.rate * slice.duration);
  if (std::abs(slice.age_ms - play.expected) > .1) {
    age = slice.age_ms / slice.duration;
    selected_age = age / m.life();
  }
  const double speed = std::pow(slice.hz / signal::hz(m.root()), m.follow() * .01);
  const double scan = play.begin_scan(slice, m, speed);
  const bool moving = bank.points.size() > 1 && m.clock() != 3;
  double cursor = signal::scan_position(m, play.position);
  spectrum_data left, right;
  spectrum(bank, cursor, left);
  std::fill_n(out.audio.begin(), slice.frames, 0);
  std::fill_n(out.detail.begin(), slice.frames, 0);

  for (unsigned start = 0; start < slice.frames;) {
    const unsigned length = segment(m, bank, play.position, scan, slice.frames - start);
    play.advance(scan * length);
    cursor = signal::scan_position(m, play.position);
    if (moving) {
      spectrum(bank, cursor, right);
    }

    const segment_clock plain{age, ms}, selected{selected_age, ms / m.life()};
    partial_sum sum(out, start, length);
    for (unsigned i = 0; i < count; ++i) {
      auto& phase = components[i];
      const auto& [step, weight] = steps[i];
      const auto end = moving ? right[i] : left[i];
      const double decay = bank.rings.empty() ? 0 : bank.rings[i];
      const harmonic wave{left[i], end, decay, {weight(start), weight.step}, outlet == i + 2};
      sum.add(wave, step, phase.plain, plain, 1, false);
      sum.add(wave, step * region.transpose, phase.selected, selected, region.strength, true);
    }
    sum.finish();
    age += length * plain.ms_per_sample;
    selected_age += length * selected.ms_per_sample;
    if (moving) {
      std::copy_n(right.begin(), count, left.begin());
    }
    start += length;
  }
  return cursor;
}

} // namespace knf::dsp
