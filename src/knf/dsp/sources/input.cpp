#include "knf/dsp/sources/source.hpp"

namespace knf::dsp {

// consecutive controls meet at their midpoint. a quadratic through those
// joins has one continuous slope and stays inside the original range.
wire_curve wire_motion::control::move(double target, const render_slice& slice) noexcept {
  if (last < 0) {
    value = last = target;
    return {target};
  }
  if (value == target && last == target) {
    return {target};
  }

  // resume the same arc if the host divided the control interval.
  const auto line = slice.ramp_to(last, target);
  const double left = slice.frames + slice.remaining;
  const double centre = line.start - .5 * slice.elapsed * line.step;
  const double slope = 2 * (centre - value) / left;
  const wire_curve curve{value, slope, (line.step - slope) * .5 / left};
  value = slice.remaining ? curve(slice.frames) : centre + .5 * left * line.step;
  return curve;
}

bool sync_divider::advance(
    const sync_clock& clock, unsigned i, double at, unsigned next
) noexcept {
  const double phase = clock.phase[i], step = clock.step[i];
  if (!at) {
    // a backwards clock leaves zero without crossing it a second time.
    if (!phase && step < 0) {
      turn = turn ? turn - 1 : length - 1;
    }
    return false;
  }

  // count signed turns, including through-zero fm. a rate change takes
  // effect at the seam, where both windows have the same value and slope.
  const int edge = turn + int(std::round(phase + at * step));
  const int left = edge % length;
  turn = std::uint8_t(left < 0 ? left + length : left);
  if (!turn) {
    length = std::uint8_t(next);
  }
  if (step < 0 && at < 1) {
    turn = turn ? turn - 1 : length - 1;
  }
  return left == 0;
}

void source_input::clear(unsigned n) noexcept {
  part = nullptr;
  tape = nullptr;
  board = nullptr;
  offset = 0;
  key_age = 0;
  std::fill_n(phase.begin(), n, 0);
  phase_driver = nullptr;
  phase_depth = {};
  pitch_wired = false;
  std::fill_n(frequency.begin(), n, 0);
  std::fill_n(ring.begin(), n, 1);

  synced = false;
  window_count = 0;
  events = {};
  std::fill_n(sync.begin(), n, sync_impulse{});
}

void source_input::add(
    const source_output& source,
    const control_values& driver,
    const control_values& wire,
    const render_slice& slice,
    wire_motion& motion,
    std::span<float> crossings
) noexcept {
  using oscillator_input::mode;
  const auto link = mode(unsigned(wire.link()));
  if (!driver.on() || !wire.on()) {
    motion = {};
    return;
  }
  const auto depth = motion.depth.move(wire.depth() * .01, slice);
  if (link != mode::sync && link != mode::pull) {
    motion.window = {};
    motion.division = {};
    if (depth.silent()) {
      return;
    }
  }

  if (link == mode::phase || link == mode::frequency || link == mode::indexed) {
    const bool single = !pitch_wired && link == mode::phase && is_oscillator(driver.kind());
    phase_driver = single ? source.clock : nullptr;
    phase_depth = depth;
    pitch_wired = true;
  }

  switch (link) {
  case mode::phase:
    for (unsigned i = 0; i < slice.frames; ++i) {
      phase[i] += source.audio[i] * depth(i) * oscillator_input::phase_range;
    }
    break;
  case mode::frequency:
  case mode::indexed: {
    // the index follows the driver's tuned centre, even when its audio
    // contains several detuned members or is itself modulated.
    const double cycles =
        link == mode::indexed
            ? oscillator_input::indexed_range * oscillator_rates(driver, slice).step
            : oscillator_input::frequency_range / slice.rate;
    for (unsigned i = 0; i < slice.frames; ++i) {
      frequency[i] += source.audio[i] * (depth(i) * cycles);
    }
    break;
  }
  case mode::sync:
  case mode::pull:
    add_clock(source, wire, slice, motion, depth, link == mode::pull, crossings);
    break;
  case mode::ring:
    for (unsigned i = 0; i < slice.frames; ++i) {
      ring[i] *= 1 + depth(i) * (source.audio[i] - 1.);
    }
    break;
  }
}

void sync_impulse::add(double at, double amount, bool soft) noexcept {
  if (amount <= 0) {
    return;
  }
  const double sum = double(hard) + pull + amount;
  remaining += (1. - at - remaining) * amount / sum;
  auto& strength = soft ? pull : hard;
  strength = float(strength + amount);
}

void source_input::add_clock(
    const source_output& source,
    const control_values& wire,
    const render_slice& slice,
    wire_motion& motion,
    wire_curve depth,
    bool soft,
    std::span<float> crossings
) noexcept {
  auto& cycle = motion.division;
  const unsigned every = unsigned(wire.every() + .5);
  if (!cycle.length) {
    cycle.length = std::uint8_t(every);
  }
  const bool divided = source.clock && (every > 1 || cycle.length > 1);
  const bool active = !depth.silent();
  synced |= active;

  window* taper = nullptr;
  if (source.clock) {
    const auto amount = motion.window.move(wire.window() * .01 * (wire.depth() * .01), slice);
    if (active && !amount.silent() && window_count < windows.size()) {
      taper = &windows[window_count++];
      taper->clock = source.clock;
      taper->amount = amount;
      taper->divided = divided;
    }
  }

  for (unsigned i = 0; i < slice.frames; ++i) {
    const double at = source.wrap[i];
    if (divided && taper) {
      taper->cycle[i] = cycle;
    }
    const bool reset = divided ? cycle.advance(*source.clock, i, at, every) : at != 0;
    // short marks in the trace show the turns between resets.
    if (!crossings.empty()) {
      crossings[i] = float(reset ? at : -at);
    }
    if (active && reset) {
      sync[i].add(at, depth(i + at), soft);
    }
  }
}

} // namespace knf::dsp
