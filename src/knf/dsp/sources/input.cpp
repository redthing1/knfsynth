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

void source_input::clear(unsigned n) noexcept {
  std::fill_n(phase.begin(), n, 0);
  std::fill_n(frequency.begin(), n, 0);
  std::fill_n(ring.begin(), n, 1);

  synced = false;
  window_count = 0;
  events = {};
  std::fill_n(sync.begin(), n, 0);
  std::fill_n(remaining.begin(), n, 0);
}

void source_input::add(
    const source_output& source,
    const control_values& driver,
    const control_values& wire,
    const render_slice& slice,
    wire_motion* motion
) noexcept {
  using oscillator_input::mode;
  const auto link = mode(unsigned(wire.link()));
  if (!driver.on() || !wire.on()) {
    if (motion) {
      *motion = {};
    }
    return;
  }
  const double level = wire.depth() * .01;
  const auto depth = motion ? motion->depth.move(level, slice) : wire_curve{level};
  if (motion && link != mode::sync) {
    motion->window = {};
  }
  if (depth.silent()) {
    if (motion) {
      motion->window = {};
    }
    return;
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
    synced = true;
    if (source.clock && window_count < windows.size()) {
      const double target = wire.window() * .01 * level;
      const auto amount = motion ? motion->window.move(target, slice) : wire_curve{target};
      if (!amount.silent()) {
        windows[window_count++] = {source.clock, amount};
      }
    }
    for (unsigned i = 0; i < slice.frames; ++i) {
      if (const double at = source.wrap[i]) {
        // clock inputs in the same sample add their depths and share
        // a crossing at their depth-weighted position.
        const double pull = depth(i + at);
        if (pull <= 0) {
          continue;
        }
        const double total = sync[i] + pull;
        remaining[i] += (1. - at - remaining[i]) * pull / total;
        sync[i] = float(total);
      }
    }
    break;
  case mode::ring:
    for (unsigned i = 0; i < slice.frames; ++i) {
      ring[i] *= 1 + depth(i) * (source.audio[i] - 1.);
    }
    break;
  }
}

} // namespace knf::dsp
