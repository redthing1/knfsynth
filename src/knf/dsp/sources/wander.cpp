#include "knf/dsp/sources/wander.hpp"

#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/oscillator.hpp"

#include <algorithm>
#include <cmath>
#include <numbers>

namespace knf::dsp {
namespace {

// each voice eases between a different pair of pitches. staggering the
// turns keeps a chord from slowing down and changing direction in unison.
struct drift_segment {
  std::uint32_t next;
  double a, b, t;

  drift_segment(unsigned slot, double position) noexcept {
    const double time = position + signal::fraction(slot * .3819660112501051);
    const auto i = std::uint32_t(std::uint64_t(time)) + 0x9e3779b1u * slot;
    t = signal::fraction(time);
    a = signal::dice(i);
    next = i + 1;
    b = signal::dice(next);
  }

  void advance() noexcept {
    t = 0;
    a = b;
    b = signal::dice(++next);
  }

  double pitch(double x) const noexcept {
    return 2 * (a + signal::smoothstep(x) * (b - a)) - 1;
  }

  double slope(double x, double octaves) const noexcept {
    const double bend = 12 * (b - a) * x * (1 - x);
    return std::numbers::ln2 * octaves * std::exp2(octaves * pitch(x)) * bend;
  }

  double integral(double width, double octaves) const noexcept {
    // four-point gauss-legendre on the pitch multiplier over this cubic.
    const double half = width * .5;
    const double centre = t + half;
    const auto pair = [&](double x) {
      const double at = half * x;
      return std::exp2(octaves * pitch(centre - at)) + std::exp2(octaves * pitch(centre + at));
    };
    return half * (.347854845137454 * pair(.861136311594053) +
                   .652145154862546 * pair(.339981043584856));
  }
};

} // namespace

double wander_at(unsigned slot, double position) noexcept {
  const drift_segment segment(slot, position);
  return segment.pitch(segment.t);
}

void wander_clock::reset(bool resume, unsigned seed) noexcept {
  first = quantum;
  if (!resume) {
    last = {};
    position = signal::dice(seed ^ 0x91ca1a7bu) * 65536.;
  }
}

double wander_clock::advance(
    const render_slice& slice, const control_values& m, oscillator_rest& rest
) noexcept {
  const double step = m.wander() ? m.wander_rate() / slice.rate : 0;
  if (rest.frames) {
    // edits at the attack belong to the new note. only a late first strike
    // has to infer its earlier motion from the incoming settings.
    rest.start = position;
    rest.motion = last;
    position += rest.frames * (rest.members ? last.step : step);
    first = quantum;
  }

  if (!step) {
    first = quantum;
    last = {};
    return -1;
  }
  if (slice.elapsed <= first || step != last.step) {
    first = slice.elapsed;
    start = position;
  }

  // sample the midpoint once for the whole interval. only commit the time
  // already rendered, since another gate can end the interval at any sample.
  const unsigned played = slice.elapsed - first + slice.frames;
  position = start + played * step;
  const double cursor = start + .5 * (played + slice.remaining) * step;
  last = {step, m.wander() / 1200., m.offset_hz() / slice.rate, cursor};
  if (rest.frames && !rest.members) {
    rest.motion = last;
  }
  return cursor;
}

double oscillator_rest::equivalent_frames(
    unsigned slot, double pitch, double rate
) const noexcept {
  const double floor = oscillator_rates::min_hz / rate;
  if (!motion.step || pitch <= floor || pitch >= oscillator_rates::max_step) {
    return frames;
  }

  // new pairs inherit the centre's clock. established members drift independently.
  if (members && slot >= members) {
    slot = 0;
  }
  drift_segment segment(slot, start);
  const double distance = frames * motion.step;
  double remaining = distance;

  // match the playing clock with the midpoint rule's endpoint correction.
  // the slopes at interior turns are zero.
  const double step = motion.step * std::min(frames, double(quantum));
  const double correction = step * step / 24;
  double total = correction * segment.slope(segment.t, motion.octaves);

  // bound attack cost even after long transport gaps. coast at the nominal
  // pitch beyond the first 32 segments, keeping the clock at the true time.
  for (unsigned i = 0; i < 32; ++i) {
    const double width = std::min(remaining, 1 - segment.t);
    total += segment.integral(width, motion.octaves);
    remaining -= width;
    if (!remaining) {
      total -= correction * segment.slope(segment.t + width, motion.octaves);
      break;
    }
    segment.advance();
  }

  // recover the unbent rate, leaving the absolute hz offset outside wander.
  // use the same elapsed time for the main, width and sub clocks.
  const double ratio = std::exp2(motion.octaves * wander_at(slot, motion.cursor));
  const double base = (pitch - motion.offset) / ratio;
  const double mean = base * ((total + remaining) / distance) + motion.offset;
  return frames * std::clamp(mean, floor, oscillator_rates::max_step) / pitch;
}

} // namespace knf::dsp
