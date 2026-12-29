#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/classic.hpp"
#include "knf/dsp/sources/formant.hpp"
#include "knf/dsp/sources/pulse.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/table_bands.hpp"

#include <algorithm>
#include <cassert>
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

double overlap(double cents, double scatter, double wander) noexcept {
  // identical copies add in amplitude. separated oscillators add closer
  // to power. ease between the two so closing detune never boosts a note.
  const double spacing = cents * .5;
  const double spread = scatter * 6;
  return 1 / (1 + spacing * spacing + spread * spread + wander * wander * .0625);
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

} // namespace

unison_layout::unison_layout(const control_values& m, double cursor) noexcept
    : count(unsigned(std::clamp(m.unison(), 1., double(limits::unison)))), detune(m.detune()),
      scatter(m.scatter() * .01), stereo(m.stereo() * .01),
      spacing(m.spacing() ? std::exp2(-m.spacing() / spacing_steps) : 1),
      wander(cursor < 0 ? 0 : m.wander()), position_in_walk(cursor), controls(m) {
  const double shared = overlap(detune, scatter, m.wander());
  const double bias = m.weight() * .01;
  if (!bias || count < 3) {
    std::fill(weights.begin() + first(), weights.end(), 1.);
    gain = 1 / std::sqrt(count * (1 + (count - 1) * shared));
    return;
  }

  // the innermost group is a single oscillator or a symmetric pair.
  // weight by position in the stack, independently of tuning and pan.
  const unsigned last = count / 2;
  const double amount = std::abs(bias);
  const double falloff = 2 * amount / (last - first());
  const double base = 1 - amount;
  double sum = 0, power = 0;
  for (unsigned pair = first(); pair <= last; ++pair) {
    const unsigned steps = bias < 0 ? pair - first() : last - pair;
    const double level = steps ? base / (base + falloff * steps) : 1;
    weights[pair] = level;
    const double voices = pair ? 2 : 1;
    sum += voices * level;
    power += voices * level * level;
  }
  gain = 1 / std::sqrt(power + shared * (sum * sum - power));
}

double unison_layout::offset_for(unsigned slot) const noexcept {
  return slot && slot <= std::size(stack_tunes) ? controls[stack_tunes[slot - 1]] : 0;
}

unison_layout::position unison_layout::placement(unsigned slot) const noexcept {
  if (slot >= end()) {
    // a retiring pair keeps its interval until its fade is over.
    return {.tune = offset_for(slot)};
  }
  const double offset = wander ? wander * drift(slot, position_in_walk) : 0;
  if (!slot) {
    return {offset, 0, 0, 0, weights[0]};
  }

  // pairs grow out from the centre. alternate their handedness so a
  // wide stack does not place every sharp voice in the same speaker.
  const unsigned pair = (slot + 1) / 2;
  const double direction = slot % 2 ? -1. : 1.;
  const double distance = double(pair * 2 - first()) / (count - 1);
  const double pan = pair % 2 ? -direction : direction;
  const double phase = signal::fraction(slot * .6180339887498949) - .5;
  // the outside pair sets the pitch range. spacing only moves inner
  // pitches, leaving pan, phase and the pitch of the centre independent.
  const double tuning = signal::bend(distance, spacing);
  return {
      detune * tuning * direction + offset,
      scatter * phase,
      stereo * distance * pan,
      direction * distance,
      weights[pair],
      offset_for(slot)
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
  if (mode == phase_mode::free) {
    // another gate can arrive before a delayed layer had a chance to play.
    resumed = free_running() ? std::max(active, resumed) : 0;
    if (!resumed) {
      next_frame = 0;
    }
  } else {
    resumed = mode == phase_mode::resume ? active : 0;
    next_frame = -1;
  }
  walk.first = quantum;
  if (!resumed) {
    walk.position = signal::dice(seed ^ 0x91ca1a7bu) * 65536.;
  }
  active = 0;
  launch_first = launch_count = 0;
  filters = {};
  contour = {};
  motion = {};
  classic = {};
  for (unsigned i = 0; i < resumed; ++i) {
    auto& o = members[i].oscillator;
    o.position = {};
    o.formant = {};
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

void oscillator_bank::seek(const preview& audition) noexcept {
  filters.sync = audition.sync;
  filters.peak = audition.peak;
  for (unsigned i = 0; i < active; ++i) {
    members[i].oscillator.position = audition.positions[i];
  }
}

void oscillator_bank::remember(preview& audition) const noexcept {
  remember(audition.positions);
  audition.sync = filters.sync;
  audition.peak = filters.peak;
}

void oscillator_bank::remember(heads& positions) const noexcept {
  for (unsigned i = 0; i < active; ++i) {
    positions[i] = members[i].oscillator.position;
  }
}

std::span<const phase_motion> oscillator_bank::modulation_history::measure(
    const source_input* input, std::span<phase_motion> motion
) noexcept {
  if (!input) {
    valid = false;
    return {};
  }
  if (!valid) {
    phase = input->phase[0];
    frequency = input->frequency[0];
    slope = 0;
    last = {};
    last.mean = frequency;
    valid = true;
  }

  bool moving = false;
  for (unsigned i = 0; i < motion.size(); ++i) {
    // fm advances the following interval. extrapolate only the phase offset,
    // then centre the bandwidth estimate on the current waveform sample.
    const double offset = input->phase[i], fm = input->frequency[i];
    const double delta = offset - phase;
    const double before = frequency + delta;
    const double after = fm + 2 * delta - slope;

    const double shift = .5 * (before + after);
    // follow changes over a steady edge's support. hold the excursion
    // longer so passing through zero won't reopen the bandwidth twice a cycle.
    const double change = std::max(std::abs(after - before), .9375 * last.change);
    const double peak = std::max(std::abs(shift), (255. / 256) * last.peak);
    const double mean = last.mean + (shift - last.mean) / 64;
    last = {
        shift,
        change < 1e-12 ? 0 : change,
        peak < 1e-12 ? 0 : peak,
        std::abs(mean) < 1e-12 ? 0 : mean,
        before
    };
    motion[i] = last;
    moving |= shift != 0 || last.change != 0 || last.mean != 0;

    phase = offset;
    frequency = fm;
    slope = delta;
  }
  return moving ? motion : std::span<const phase_motion>{};
}

double oscillator_bank::drift_clock::advance(const render_slice& slice, double speed) noexcept {
  const double increment = speed / slice.rate;
  if (slice.elapsed <= first || increment != step) {
    first = slice.elapsed;
    start = position;
    step = increment;
  }

  // sample the midpoint once for the whole interval. only commit the time
  // already rendered, since another gate can end the interval at any sample.
  const unsigned played = slice.elapsed - first + slice.frames;
  position = start + played * step;
  return start + .5 * (played + slice.remaining) * step;
}

void oscillator_audition::select(
    node_id id, unsigned outlet, const render_slice& slice
) noexcept {
  // moving the cursor should glide the same filter, with no reset at each stem.
  const bool peak = outlet > source_taps::peak;
  const unsigned member = peak ? 0 : outlet - source_taps::member;
  const bool held = source == id && next == slice.frame && peak == (ratio > 0);
  if (!held || slot != member) {
    const auto prior = last;
    *this = {};
    source = id;
    slot = member;
    from = prior;
    fade = held ? 1 : 0;
  }
  ratio = peak ? double(outlet - source_taps::peak) / source_taps::peak_steps : 0;
  next = slice.frame + slice.frames;
}

void oscillator_audition::deliver(
    const sample_block& samples, source_output& out, const render_slice& slice, bool fresh
) noexcept {
  // switching members changes phase instantly. join the two endpoints
  // without running the previous member for a second time.
  if (fresh) {
    fade = 0;
  }
  unsigned i = 0;
  for (; fade > 0 && i < slice.frames; ++i) {
    out.preview[i] =
        float(std::lerp(double(samples[i]), double(from), signal::smoothstep(fade)));
    fade -= 1. / (.0015 * slice.rate);
  }
  std::copy(samples.begin() + i, samples.begin() + slice.frames, out.preview.begin() + i);
  std::fill_n(out.preview_side.begin(), slice.frames, 0);
  out.monitor = source_tap::preview;
  last = out.preview[slice.frames - 1];
}

void oscillator_bank::audition(
    oscillator_audition& tap,
    module_view model,
    const render_slice& slice,
    const source_input* input,
    source_output& out,
    oscillator_frame frame
) const noexcept {
  const unison_layout layout(model.values);
  if (tap.slot < layout.first() || tap.slot >= layout.end() ||
      (layout.count == 1 && active <= 1)) {
    tap.next = -1;
    return;
  }

  // follow the real clocks, but never seed a member's filter with the sum.
  auto isolated = *this;
  if (active) {
    isolated.filters = tap.filters;
  }

  // a second scan has its own mutable position for each member.
  frame.table.workspace = nullptr;
  source_output result;
  if (const auto* group = frame.table.group) {
    auto positions = group->positions;
    const table_group_scan copy{group->controls, group->step, positions, group->amount};
    frame.table.group = &copy;
    isolated.play(model, slice, input, result, frame, tap.slot);
  } else {
    isolated.play(model, slice, input, result, frame, tap.slot);
  }

  tap.filters = isolated.filters;
  tap.deliver(result.audio, out, slice, !active);
}

void oscillator_bank::render(
    module_view model,
    const render_slice& slice,
    const source_input* input,
    source_output& out,
    oscillator_frame frame
) noexcept {
  auto* tap = out.audition;
  if (tap && !tap->ratio) {
    audition(*tap, model, slice, input, out, frame);
  }
  play(model, slice, input, out, frame);
  if (tap && tap->ratio && model.values.has(param::peak_width)) {
    tap->filters.peak.listen(model.values, slice, out, tap->ratio);
  }
}

void oscillator_bank::play(
    module_view model,
    const render_slice& slice,
    const source_input* input,
    source_output& out,
    oscillator_frame frame,
    std::optional<unsigned> selected
) noexcept {
  const auto& [wave, pulses, table, peak_band] = frame;
  auto& [sync, peak, projection] = filters;
  const auto* group = table.group;
  const auto read = table.read;
  const double travel = table.step.travel;
  const auto& m = model.values;
  auto& centre = members.front();
  auto base = slice;
  const double cursor = m.wander() ? walk.advance(slice, m.wander_rate()) : -1;
  if (m.wander()) {
    base.hz *= std::exp2(m.wander() * drift(0, cursor) / 1200.);
  } else {
    walk.first = quantum;
  }

  std::array<phase_motion, quantum> speeds;
  const auto speed = motion.measure(input, std::span(speeds).first(slice.frames));

  std::optional<unison_layout> stack;
  if (m.unison() != 1 || active > 1) {
    stack.emplace(m, cursor);
  }
  const auto start_pair = [&](unsigned i) {
    auto& voice = members[i];
    if (i >= resumed) {
      voice.oscillator = centre.oscillator;
      if (group) {
        group->positions[i] = group->positions.front();
      }
    }
    voice.level = voice.balance = 0;
    voice.offset = stack->placement(i).phase;
  };

  // an isolated member uses the same single-oscillator path, including
  // input projection, sync and the moving peak, before any weight or pan.
  member_shift single{.travel = travel, .read = read};
  if (selected) {
    single.slot = *selected;
    if (*selected) {
      if (*selected >= active) {
        start_pair(*selected);
      }
      const auto pos = stack->placement(*selected);
      single.phase = slice.ramp_to(members[*selected].offset, pos.phase);
      single.lane = pos.lane;
      base = pos.transpose(slice);
    }
    stack.reset();
  }
  const unsigned end = stack ? std::max(active, stack->end()) : 1;

  projected_cycle projected(slice.frames + slice.remaining);
  const auto predict = [&](const auto& range) {
    // sync already supplies a fractional path and its own reconstruction.
    const auto path = input && input->synced ? std::span<const phase_motion>{} : speed;
    projection_band band;
    if (!path.empty()) {
      band = range(oscillator_rates(m, base));
      // a manually voiced stack can span several octaves. all members pass
      // through one projection filter, even when its centre is silent.
      for (unsigned slot = 1; slot < end; ++slot) {
        if (!stack->offset_for(slot)) {
          continue;
        }
        const auto pos = stack->placement(slot);
        if (pos.weight || (slot < active && members[slot].level)) {
          band.include(range(oscillator_rates(m, pos.transpose(slice))));
        }
      }
    }
    projected.prepare(projection, path, band, wave || read == table_output::split);
  };
  if (wave || m.kind() == module_kind::formant || m.kind() == module_kind::table) {
    predict([&](oscillator_rates rates) -> projection_band {
      if (wave) {
        wave->update(
            m, drawing_as<harmonic_frames>(model.drawing), harmonic_state::count(rates.step)
        );
        return {rates.side_rate, double(std::max(1u, wave->last))};
      }
      if (m.kind() == module_kind::table) {
        return {rates.side_rate, table_bands(model, rates.side_rate).highest()};
      }
      const formant_packet packet(m, rates.step * slice.rate, rates.side_rate);
      return {rates.side_rate, packet.top()};
    });
  }

  std::optional<classic_stack> tones;
  std::optional<classic_wave> cycle;
  if (m.kind() == module_kind::osc) {
    tones.emplace(m, slice, classic, !active);
    auto controls = tones->common;
    if (single.slot && !tones->shared) {
      controls = tones->member(members[single.slot].tone, single.lane, single.slot >= active);
    }
    const bool sine = (!stack || tones->shared) && controls.sine_only();
    predict([&](oscillator_rates rates) {
      return projection_band{sine ? rates.side_rate : 0.};
    });
    cycle.emplace(controls, slice.frames, speed, projected.active() ? &projected : nullptr);
  }

  // the pulse contour moves once for the whole stack, including a silent centre.
  std::optional<pulse_wave> pulse;
  if (m.kind() == module_kind::pulse) {
    assert(pulses);
    pulse.emplace(m, slice, contour, *pulses, speed);
    predict([&](oscillator_rates rates) { return pulse->range(rates); });
  }

  double idle_frames = 0;
  if (free_running()) {
    idle_frames = double(std::max<std::int64_t>(0, slice.frame - next_frame));
    next_frame = slice.frame + slice.frames;
  }

  const bool fresh = !active;
  const bool detail_output = wave || read == table_output::split;
  sync_events events(input, slice.frames);
  formant_cache packets;
  oscillator_source source{
      model,
      wave,
      cycle ? &*cycle : nullptr,
      input,
      table,
      events.input ? &events : nullptr,
      pulse ? &*pulse : nullptr,
      table_motion{m.kind() == module_kind::table ? speed : std::span<const phase_motion>{}},
      idle_frames,
      fresh ? launch_ticks.data() : nullptr,
      projected.active() ? &projected : nullptr,
      &packets
  };
  const auto finish = [&] {
    if (projected.active()) {
      projected.finish(projection, out, slice.frames, *input);
    }
    if (events.input || sync.audio.active()) {
      sync.render(events, slice, out, detail_output, fresh);
    }
    if (m.has(param::peak_gain) && (m.peak_gain() || peak.active() || peak_band)) {
      const auto route = peak_band       ? peak_route::band
                         : detail_output ? peak_route::group
                                         : peak_route::full;
      peak.render(m, slice, out, route, fresh);
    }
  };

  if (!stack) {
    if (fresh) {
      launch_count = 1;
    }
    active = 1;
    resumed = 0;
    auto& one = members[single.slot];
    one.level = 1;
    one.oscillator.render(source, base, out, single);
    out.stereo = false;
    return finish();
  }

  const auto& layout = *stack;
  out.stereo = false;

  // new members start from the same played phase as the centre. a change
  // of count fades voices in and out over the current control interval.
  for (unsigned i = std::max(1u, active); i < end; ++i) {
    start_pair(i);
  }
  resumed = 0;

  const double anchor = layout.gain * layout.weights[0];
  if (fresh) {
    launch_first = layout.first();
    launch_count = layout.count;
    centre.level = anchor;
  }
  const bool clock_only = anchor == 0 && centre.level == 0;
  const auto anchor_level = slice.ramp_to(centre.level, anchor);
  centre.oscillator.render(
      source,
      base,
      out,
      {.travel = travel, .read = read, .level = anchor_level},
      clock_only ? member_mode::clock : member_mode::centre
  );

  stereo_sum audio, detail;
  const auto add = [&](const source_output& voice, ramp level, ramp pan = {}) {
    audio.add(voice.audio, slice.frames, level, pan);
    if (detail_output) {
      detail.add(voice.detail, slice.frames, level, pan);
    }
  };
  if (!clock_only) {
    add(out, anchor_level);
  }

  source_output voice;
  for (unsigned slot = 1; slot < end; ++slot) {
    auto& member = members[slot];
    const auto pos = layout.placement(slot);
    const double weight = layout.gain * pos.weight;
    // positive pan is right. the mixer adds the side signal to the left.
    const double side = -pos.pan * weight;
    if (fresh) {
      member.level = weight;
      member.balance = side;
    }
    const auto level = slice.ramp_to(member.level, weight);
    const auto balance = slice.ramp_to(member.balance, side);
    const auto phase =
        slice.ramp_to(member.offset, slot < layout.end() ? pos.phase : member.offset);
    const auto shifted = pos.transpose(slice);

    // keep silent pitches moving so a held note can open up again in phase.
    const bool silent = !level.start && !level.step;
    if (tones && !tones->shared) {
      const auto controls = tones->member(member.tone, pos.lane, slot >= active);
      source.classic = &cycle.emplace(controls, slice.frames, speed, source.projector);
    }
    member.oscillator.render(
        source,
        shifted,
        voice,
        {phase, pos.lane, travel, read, slot, level, balance},
        silent ? member_mode::clock : member_mode::pair
    );

    if (silent) {
      continue;
    }
    add(voice, level, balance);
    if (balance.start || balance.step) {
      out.stereo = true;
    }
  }

  audio.finish(out.audio, out.side, slice.frames, out.stereo);
  if (detail_output) {
    detail.finish(out.detail, out.detail_side, slice.frames, out.stereo);
  }
  active = slice.remaining ? end : layout.end();
  finish();
}

} // namespace knf::dsp
