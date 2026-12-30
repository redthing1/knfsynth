#include "knf/dsp/sources/bow.hpp"

#include "knf/dsp/signal.hpp"
#include "knf/dsp/sinc.hpp"
#include "knf/dsp/sources/oscillator.hpp"

#include <cmath>

namespace knf::dsp {

double bow_stroke::frequency(const control_values& m, double reference, double rate) noexcept {
  return std::clamp(tuned_hz(m, reference), 8., .466 * rate);
}

bow_stroke::bow_stroke(const control_values& m, double hz) noexcept
    : speed(m.speed() * .02), pressure(m.force() * .0056), point(m.position() * .01),
      damping(2 + m.damp() * .04),
      reflection(std::exp(-1500 * std::log(10.) / (m.decay() * hz))) {}

void bowed_string::half::write(unsigned at, double outgoing) noexcept {
  wave[at] = float(outgoing);
  if (at < taps - 1) {
    wave[at + period] = wave[at];
  }
}

void bowed_string::place(double position, double loss) noexcept {
  if (point == position && damping == loss) {
    return;
  }
  point = position;
  damping = loss;
  const double centre = period * position;
  distance = unsigned(centre) - taps / 2 + 1;

  // widening the contact softens high modes. positive weights keep either
  // reflection passive, even when the bow moves across a tap boundary.
  double sum = 0;
  for (unsigned i = 0; i < taps; ++i) {
    const double x = (distance + i - centre) / loss;
    const double w = std::max(0., 1 - x * x);
    const double cube = w * w * w;
    weight[i] = float(cube * cube);
    sum += weight[i];
  }
  for (auto& w : weight) {
    w = float(w / sum);
  }
}

bowed_string::sample bowed_string::advance(const bow_stroke& stroke) noexcept {
  // keep the contact slower than either travelling wave, including
  // a jump from one end of the position control to the other.
  constexpr double travel = .5 / period;
  const double position =
      point ? std::clamp(stroke.point, point - travel, point + travel) : stroke.point;
  place(position, stroke.damping);
  // a tap d from the bridge is exactly period - d from the other end.
  // read the same window backwards to cancel its fractional delay.
  const unsigned a = (head - distance - taps + 1) % period;
  const unsigned b = (head + distance) % period;
  double left = 0, right = 0;
  for (unsigned i = 0; i < taps; ++i) {
    left += weight[taps - 1 - i] * bridge.wave[a + i];
    right += weight[i] * neck.wave[b + i];
  }
  left *= -stroke.reflection;
  right *= -stroke.reflection;

  // the returning string follows the hair at low relative speed. as the
  // string slips, the waves can cross the contact almost unimpeded.
  constexpr unsigned attack = period / 8;
  const double speed = start < attack ? stroke.speed * ++start / attack : stroke.speed;
  const double slip = speed - (left + right);
  double grip = 0;
  if (stroke.pressure > 0) {
    const double x = slip * point / stroke.pressure;
    const double square = x * x;
    grip = 1 / (1 + square * square);
  }
  const double force = grip * slip;
  bridge.write(head, right + force);
  neck.write(head, left + force);
  head = (head + 1) % period;
  return {left * point, grip};
}

namespace {

constexpr unsigned taps = bow_output::taps;
constexpr unsigned phases = 256;
constexpr unsigned radius = taps / 2;

// one kernel for both sides of the conversion. between them, samples
// lie on the slower of the two clocks, even during a continuous bend.
const auto weights = [] {
  constexpr double band = double(sinc::lobes) / radius;
  std::array<std::array<float, taps>, phases + 1> rows{};
  for (unsigned p = 0; p <= phases; ++p) {
    const double offset = double(p) / phases;
    for (unsigned i = 0; i < taps; ++i) {
      rows[p][i] = float(band * sinc::weight(i + offset - radius, band));
    }
  }
  return rows;
}();

class pulse {
  unsigned row;
  float mix;

public:
  explicit pulse(double phase) noexcept
      : row(std::min(unsigned(phase * phases), phases - 1)), mix(float(phase * phases - row)) {}

  float operator()(unsigned i) const noexcept {
    const auto a = weights[row][i];
    return a + mix * (weights[row + 1][i] - a);
  }
};

} // namespace

void bow_output::advance(double step) noexcept {
  scale = 1 / std::max(1., step);
  phase += std::min(1., step);
  if (phase >= 1) {
    phase -= 1;
    std::move(window.begin() + 1, window.end(), window.begin());
    window.back() = 0;
  }
}

void bow_output::add(double value, double age) noexcept {
  // the contact can fall on either side of the latest whole sample.
  const double time = phase - age * scale;
  const unsigned skip = time < 0 ? 0 : 1;
  const pulse kernel(skip - time);
  const float level = float(value * scale);
  for (unsigned i = 0; i < taps; ++i) {
    window[taps - 1 + skip + i] += level * kernel(i);
  }
}

double bow_output::read() const noexcept {
  const pulse kernel(1 - phase);
  double sum = 0;
  for (unsigned i = 0; i < taps; ++i) {
    sum += window[i] * kernel(i);
  }
  return sum;
}

double bow_source::render(
    const control_values& m, const render_slice& slice, sample_block& out
) noexcept {
  const double hz = bow_stroke::frequency(m, slice.hz, slice.rate);
  const double ticks = bowed_string::period * hz / slice.rate;
  const bow_stroke target(m, hz);
  if (step == 0) {
    step = ticks;
    hand = target;
  }
  const auto clock = slice.ramp_to(step, ticks);
  const auto speed = slice.ramp_to(hand.speed, target.speed);
  const auto pressure = slice.ramp_to(hand.pressure, target.pressure);
  const auto position = slice.ramp_to(hand.point, target.point);
  const auto damping = slice.ramp_to(hand.damping, target.damping);
  const double held = std::ceil((slice.gate_ms - slice.age_ms) * slice.rate * .001 - 1e-7);
  // a slow, hard stroke can leave a static load at the bridge.
  const double highpass = 1 - std::exp(-signal::tau * 12 / slice.rate);

  for (unsigned i = 0; i < slice.frames; ++i) {
    const double rate = clock(i);
    output.advance(rate);
    phase += rate;
    if (phase >= 1) {
      bow_stroke stroke;
      stroke.speed = speed(i);
      stroke.pressure = i < held ? pressure(i) : 0;
      stroke.point = position(i);
      stroke.damping = damping(i);
      stroke.reflection = target.reflection;
      do {
        phase -= 1;
        const auto [value, hold] = string.advance(stroke);
        output.add(value, phase);
        auto& old = contact[head % contact.size()];
        const float current = float(hold);
        grip += double(current) - old;
        old = current;
        ++head;
      } while (phase >= 1);
    }

    const double value = output.read();
    mean += highpass * (value - mean);
    out[i] = float(value - mean);
  }
  return signal::unit(grip / contact.size());
}

} // namespace knf::dsp
