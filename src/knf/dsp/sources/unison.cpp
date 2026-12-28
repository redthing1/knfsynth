#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/source.hpp"

#include <algorithm>
#include <cmath>

namespace knf::dsp {
namespace {

double normalise(unsigned count, double cents, double scatter) noexcept {
  // identical copies add in amplitude. separated oscillators add closer
  // to power. ease between the two so closing detune never boosts a note.
  const double spacing = cents * .5;
  const double spread = scatter * 6;
  const double overlap = 1 / (1 + spacing * spacing + spread * spread);
  return 1 / std::sqrt(count * (1 + (count - 1) * overlap));
}

void scale(sample_block& out, unsigned frames, ramp level) noexcept {
  for (unsigned i = 0; i < frames; ++i) {
    out[i] *= level(i);
  }
}

void mix(sample_block& out, const sample_block& in, unsigned frames, ramp level) noexcept {
  if (!level.step) {
    for (unsigned i = 0; i < frames; ++i) {
      out[i] += in[i] * level.start;
    }
    return;
  }
  for (unsigned i = 0; i < frames; ++i) {
    out[i] += in[i] * level(i);
  }
}

} // namespace

unison_layout::unison_layout(const control_values& m) noexcept
    : count(unsigned(std::clamp(m.unison(), 1., double(limits::unison)))),
      gain(normalise(count, m.detune(), m.scatter() * .01)), detune(m.detune()),
      scatter(m.scatter() * .01), stereo(m.stereo() * .01) {}

unison_layout::position unison_layout::placement(unsigned slot) const noexcept {
  if (!slot || slot >= end()) {
    return {};
  }

  // pairs grow out from the centre. alternate their handedness so a
  // wide stack does not place every sharp voice in the same speaker.
  const unsigned pair = (slot + 1) / 2;
  const double direction = slot % 2 ? -1. : 1.;
  const double distance = double(pair * 2 - first()) / (count - 1);
  const double pan = pair % 2 ? direction : -direction;
  const double phase = signal::fraction(slot * .6180339887498949) - .5;
  return {detune * distance * direction, scatter * phase, stereo * distance * pan};
}

void oscillator_bank::reset(phase_mode mode, unsigned seed) noexcept {
  // a resumed voice keeps the beating between the oscillators. wave,
  // level and scan ramps always start from the new note's settings.
  resumed = mode == phase_mode::flow ? active : 0;
  active = 0;
  for (unsigned i = 0; i < resumed; ++i) {
    auto& o = members[i].oscillator;
    o = {.phase = o.phase, .side = o.side, .sub = o.sub};
  }
  if (!resumed) {
    members.front() = {};
    if (mode == phase_mode::random) {
      auto& o = members.front().oscillator;
      o.phase = signal::dice(seed);
      o.side = signal::fraction(o.phase + .13);
      o.sub = o.phase * .5;
    }
  }
}

void oscillator_bank::seek(double position) noexcept {
  for (unsigned i = 0; i < active; ++i) {
    members[i].oscillator.position = position;
  }
}

void oscillator_bank::render(
    module_view model,
    harmonic_state* wave,
    const render_slice& slice,
    const source_input* input,
    source_output& out
) noexcept {
  const auto& m = model.values;
  auto& centre = members.front();
  if (m.unison() == 1 && active <= 1) {
    active = 1;
    resumed = 0;
    centre.level = 1;
    centre.oscillator.render(model, wave, slice, input, out);
    out.stereo = false;
    return;
  }

  const unison_layout layout(m);
  const unsigned end = std::max(active, layout.end());
  const bool fresh = !active;
  out.stereo = false;

  // new members start from the same played phase as the centre. a change
  // of count fades voices in and out over the current control interval.
  for (unsigned i = std::max(1u, active); i < end; ++i) {
    auto& voice = members[i];
    if (i >= resumed) {
      voice.oscillator = centre.oscillator;
    }
    voice.level = voice.balance = 0;
    voice.offset = layout.placement(i).phase;
  }
  resumed = 0;

  const double anchor = layout.first() ? 0 : layout.gain;
  if (fresh) {
    centre.level = anchor;
  }
  const bool clock_only = anchor == 0 && centre.level == 0;
  centre.oscillator.render(model, wave, slice, input, out, {}, clock_only);
  if (clock_only) {
    std::fill_n(out.audio.begin(), slice.frames, 0);
    if (wave) {
      std::fill_n(out.detail.begin(), slice.frames, 0);
    }
  } else {
    const auto level = slice.ramp_to(centre.level, anchor);
    scale(out.audio, slice.frames, level);
    if (wave) {
      scale(out.detail, slice.frames, level);
    }
  }

  source_output voice;
  for (unsigned slot = 1; slot < end; ++slot) {
    auto& member = members[slot];
    const auto pos = layout.placement(slot);
    const double weight = slot < layout.end() ? layout.gain : 0;
    if (fresh) {
      member.level = weight;
      member.balance = pos.pan * weight;
    }
    const auto mid = slice.ramp_to(member.level, weight);
    const auto side = slice.ramp_to(member.balance, pos.pan * weight);
    const auto phase = slice.ramp_to(member.offset, weight ? pos.phase : member.offset);
    auto shifted = slice;
    shifted.hz *= std::exp2(pos.cents / 1200.);
    member.oscillator.render(model, wave, shifted, input, voice, phase);

    mix(out.audio, voice.audio, slice.frames, mid);
    if (wave) {
      mix(out.detail, voice.detail, slice.frames, mid);
    }
    if (!side.start && !side.step) {
      continue;
    }
    if (!out.stereo) {
      std::fill_n(out.side.begin(), slice.frames, 0);
      if (wave) {
        std::fill_n(out.detail_side.begin(), slice.frames, 0);
      }
      out.stereo = true;
    }
    mix(out.side, voice.audio, slice.frames, side);
    if (wave) {
      mix(out.detail_side, voice.detail, slice.frames, side);
    }
  }
  active = slice.remaining ? end : layout.end();
}

} // namespace knf::dsp
