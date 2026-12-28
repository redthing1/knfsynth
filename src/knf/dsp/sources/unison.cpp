#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/classic.hpp"
#include "knf/dsp/sources/source.hpp"

#include <algorithm>
#include <cmath>
#include <optional>

namespace knf::dsp {
namespace {

constexpr double spacing_steps = 50;

// each voice eases between a different pair of pitches. staggering the
// turns keeps a chord from slowing down and changing direction in unison.
double drift(unsigned slot, double position) noexcept {
  const double time = position + signal::fraction(slot * .3819660112501051);
  const auto i = std::uint32_t(time) + 0x9e3779b1u * slot;
  const double t = signal::fraction(time);
  const double blend = signal::smoothstep(t);
  const double a = signal::dice(i), b = signal::dice(i + 1);
  return 2 * (a + blend * (b - a)) - 1;
}

double normalise(unsigned count, double cents, double scatter, double wander) noexcept {
  // identical copies add in amplitude. separated oscillators add closer
  // to power. ease between the two so closing detune never boosts a note.
  const double spacing = cents * .5;
  const double spread = scatter * 6;
  const double overlap =
      1 / (1 + spacing * spacing + spread * spread + wander * wander * .0625);
  return 1 / std::sqrt(count * (1 + (count - 1) * overlap));
}

// sum before rounding. when the whole stack converges, even sixteen
// coincident voices must give back the original centre sample.
struct sum {
  std::array<double, quantum> values{};

  void add(const sample_block& in, unsigned frames, ramp level) noexcept {
    if (!level.step) {
      for (unsigned i = 0; i < frames; ++i) {
        values[i] += in[i] * level.start;
      }
      return;
    }
    for (unsigned i = 0; i < frames; ++i) {
      values[i] += in[i] * level(i);
    }
  }

  void finish(sample_block& out, unsigned n) const noexcept {
    std::copy_n(values.begin(), n, out.begin());
  }
};

// each channel pair rounds to float only after all members have played.
struct stereo_sum {
  sum mid, side;

  void add(const sample_block& in, unsigned frames, ramp level, ramp pan) noexcept {
    mid.add(in, frames, level);
    if (pan.start || pan.step) {
      side.add(in, frames, pan);
    }
  }

  void finish(
      sample_block& out, sample_block& width, unsigned frames, bool stereo
  ) const noexcept {
    mid.finish(out, frames);
    if (stereo) {
      side.finish(width, frames);
    }
  }
};

struct mix {
  stereo_sum audio, detail, band;

  void add(
      const source_output* main,
      const source_output* moved,
      bool split,
      unsigned frames,
      ramp level,
      ramp pan
  ) noexcept {
    if (main) {
      audio.add(main->audio, frames, level, pan);
      if (split) {
        detail.add(main->detail, frames, level, pan);
      }
    }
    if (moved) {
      band.add(moved->audio, frames, level, pan);
    }
  }

  void finish(
      source_output* main, source_output* moved, bool split, unsigned frames, bool stereo
  ) const noexcept {
    if (main) {
      audio.finish(main->audio, main->side, frames, stereo);
      if (split) {
        detail.finish(main->detail, main->detail_side, frames, stereo);
      }
    }
    if (moved) {
      band.finish(moved->audio, moved->side, frames, stereo);
    }
  }
};

} // namespace

unison_layout::unison_layout(const control_values& m, double cursor) noexcept
    : count(unsigned(std::clamp(m.unison(), 1., double(limits::unison)))),
      gain(normalise(count, m.detune(), m.scatter() * .01, m.wander())), detune(m.detune()),
      scatter(m.scatter() * .01), stereo(m.stereo() * .01),
      spacing(m.spacing() ? std::exp2(-m.spacing() / spacing_steps) : 1),
      wander(cursor < 0 ? 0 : m.wander()), position_in_walk(cursor) {}

unison_layout::position unison_layout::placement(unsigned slot) const noexcept {
  if (slot >= end()) {
    return {};
  }
  const double offset = wander ? wander * drift(slot, position_in_walk) : 0;
  if (!slot) {
    return {offset, 0, 0, 0};
  }

  // pairs grow out from the centre. alternate their handedness so a
  // wide stack does not place every sharp voice in the same speaker.
  const unsigned pair = (slot + 1) / 2;
  const double direction = slot % 2 ? -1. : 1.;
  const double distance = double(pair * 2 - first()) / (count - 1);
  const double pan = pair % 2 ? direction : -direction;
  const double phase = signal::fraction(slot * .6180339887498949) - .5;
  // the outside pair sets the pitch range. spacing only moves inner
  // pitches, leaving pan, phase and the pitch of the centre independent.
  const double tuning = signal::bend(distance, spacing);
  return {
      detune * tuning * direction + offset,
      scatter * phase,
      stereo * distance * pan,
      direction * distance
  };
}

double unison_layout::spacing_for(double distance, double tuning) noexcept {
  if (distance <= 0 || distance >= 1) {
    return 0;
  }
  const double y = std::clamp(tuning, 1e-6, 1 - 1e-6);
  return spacing_steps * std::log2(y * (1 - distance) / (distance * (1 - y)));
}

void oscillator_bank::reset(phase_mode mode, unsigned seed) noexcept {
  // a resumed voice keeps the beating between the oscillators. wave,
  // level and scan ramps always start from the new note's settings.
  resumed = mode == phase_mode::flow ? active : 0;
  if (!resumed) {
    walk = signal::dice(seed ^ 0x91ca1a7bu) * 65536.;
  }
  active = 0;
  skew = shape = -1;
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

void oscillator_bank::seek(table_position position) noexcept {
  for (unsigned i = 0; i < active; ++i) {
    members[i].oscillator.position = position;
  }
}

void oscillator_bank::seek(const heads& positions) noexcept {
  for (unsigned i = 0; i < active; ++i) {
    members[i].oscillator.position = positions[i];
  }
}

void oscillator_bank::remember(heads& positions) const noexcept {
  for (unsigned i = 0; i < active; ++i) {
    positions[i] = members[i].oscillator.position;
  }
}

void oscillator_bank::render(
    module_view model,
    harmonic_state* wave,
    const render_slice& slice,
    const source_input* input,
    source_output& out,
    table_frame table
) noexcept {
  const auto& [step, read, group, home, group_home] = table;
  const double travel = step.travel;
  const auto& m = model.values;
  auto& centre = members.front();
  const double cursor = walk;
  auto base = slice;
  if (m.wander()) {
    base.hz *= std::exp2(m.wander() * drift(0, cursor) / 1200.);
    // a host may deliver one control period in many pieces. all pieces
    // see the same pitch, even during a change of rate.
    if (!slice.remaining) {
      walk += (slice.frames + slice.elapsed) * m.wander_rate() / slice.rate;
    }
  }

  std::optional<classic_wave> cycle;
  if (m.kind() == module_kind::osc) {
    const double target = .5 + .0093 * (m.skew() - 50);
    const bool fresh = skew < 0;
    if (fresh) {
      skew = target;
      shape = m.shape();
    }
    const auto bend = slice.ramp_to(skew, target);
    const auto position = slice.ramp_to(shape, m.shape());
    cycle.emplace(position, bend, slice.frames, fresh);
  }
  const oscillator_source source{model, wave, cycle ? &*cycle : nullptr, input, table};

  if (m.unison() == 1 && active <= 1) {
    active = 1;
    resumed = 0;
    centre.level = 1;
    centre.oscillator.render(source, base, out, {.travel = travel, .read = read});
    out.stereo = false;
    return;
  }

  const unison_layout layout(m, cursor);
  const unsigned end = std::max(active, layout.end());
  const bool fresh = !active;
  out.stereo = false;

  // new members start from the same played phase as the centre. a change
  // of count fades voices in and out over the current control interval.
  for (unsigned i = std::max(1u, active); i < end; ++i) {
    auto& voice = members[i];
    if (i >= resumed) {
      voice.oscillator = centre.oscillator;
      if (group) {
        group->positions[i] = group->positions.front();
      }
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
  const bool detail_output = wave || read == table_output::split;
  centre.oscillator.render(
      source,
      base,
      out,
      {.travel = travel, .read = read},
      clock_only ? member_mode::clock : member_mode::centre
  );

  mix active_mix;
  auto* moved = group ? &group->out : nullptr;
  std::optional<mix> return_mix;
  if (home || group_home) {
    return_mix.emplace();
  }
  const auto add = [&](const source_output& voice, ramp level, ramp pan = {}) {
    active_mix.add(&voice, moved, detail_output, slice.frames, level, pan);
    if (return_mix) {
      return_mix->add(home, group_home, detail_output, slice.frames, level, pan);
    }
  };
  if (!clock_only) {
    add(out, slice.ramp_to(centre.level, anchor));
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
    const auto level = slice.ramp_to(member.level, weight);
    const auto balance = slice.ramp_to(member.balance, pos.pan * weight);
    const auto phase = slice.ramp_to(member.offset, weight ? pos.phase : member.offset);
    auto shifted = slice;
    shifted.hz *= std::exp2(pos.cents / 1200.);
    member.oscillator.render(
        source, shifted, voice, {phase, pos.lane, travel, read, slot}, member_mode::pair
    );

    add(voice, level, balance);
    if (balance.start || balance.step) {
      out.stereo = true;
    }
  }

  active_mix.finish(&out, moved, detail_output, slice.frames, out.stereo);
  if (return_mix) {
    return_mix->finish(home, group_home, detail_output, slice.frames, out.stereo);
  }
  active = slice.remaining ? end : layout.end();
}

} // namespace knf::dsp
