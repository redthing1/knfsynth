#include "knf/dsp/sources/source_peak.hpp"
#include "knf/dsp/sources/source.hpp"

namespace knf::dsp {

void source_peak::render(
    const control_values& m,
    const render_slice& slice,
    source_output& out,
    peak_route route,
    bool fresh
) noexcept {
  const peak_response target(m, tuned_hz(m, slice.hz) / slice.rate);
  process(target, slice, out, route, fresh);
}

void source_peak::listen(
    const control_values& m, const render_slice& slice, source_output& out, double ratio
) noexcept {
  // hear the spectrum as drawn, including the existing peak. never feed
  // the sweep back into a linked oscillator or the actual band outlet.
  const peak_response target(tuned_hz(m, slice.hz) / slice.rate, ratio, m.peak_width(), 0);
  process(target, slice, out, peak_route::probe, true);
  out.monitor = source_tap::preview;
}

void source_peak::process(
    const peak_response& target,
    const render_slice& slice,
    source_output& out,
    peak_route route,
    bool fresh
) noexcept {
  if (!running) {
    running = true;
    current = target;
    if (!fresh) {
      current.amount = 0;
    }
  }

  const peak_sweep sweep(current, target, slice.frames, slice.remaining);
  const bool split = route == peak_route::band;

  for (unsigned i = 0; i < slice.frames; ++i) {
    const auto p = sweep(i);
    if (route == peak_route::probe) {
      main.step(out.audio[i], p, &out.preview[i]);
      if (out.stereo) {
        side.step(out.side[i], p, &out.preview_side[i]);
      }
      continue;
    }
    out.audio[i] = main.step(out.audio[i], p, split ? &out.detail[i] : nullptr);
    if (out.stereo) {
      out.side[i] = side.step(out.side[i], p, split ? &out.detail_side[i] : nullptr);
    }
    if (route == peak_route::group) {
      out.detail[i] = group.step(out.detail[i], p);
      if (out.stereo) {
        out.detail_side[i] = group_side.step(out.detail_side[i], p);
      }
    }
  }

  if (!out.stereo) {
    side = group_side = {};
  }
  if (route != peak_route::group) {
    group = group_side = {};
  }
  if (!slice.remaining && !target.amount && !split && route != peak_route::probe) {
    *this = {};
  }
}

} // namespace knf::dsp
