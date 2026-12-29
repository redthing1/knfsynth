#include "knf/dsp/signal.hpp"
#include "knf/player/render.hpp"

namespace knf::player {
namespace {

double global_cycle(const control_values& m, const render_time& time) noexcept {
  switch (int(m.clock())) {
  case 3:
    return time.beat / tempo::period_beats(m);
  case 4:
    return time.song_seconds * m.rate();
  default:
    return time.midpoint() * m.rate() / time.rate;
  }
}

double capture(voice& note, unsigned slot, const module_spec& mod) noexcept {
  if (!note.captured[slot]) {
    note.captured[slot] = true;
    note.cycles[slot] = note.phase * mod.base.rate();
    if (!note.controls.held[slot]) {
      note.locks[slot] = signal::lfo(mod.base, note.cycles[slot]);
    }
  }
  return note.locks[slot];
}

} // namespace

void motion::sample(
    const program& patch, const render_time& time, channel_controls input
) noexcept {
  live = input;
  count = 0;
  auto rules = patch.rules();
  for (const auto& mod : patch.settings().modulators) {
    auto& src = sampled[count++];
    src = {};
    const auto& m = mod.base;
    if (mod.kind() == module_kind::repeat) {
      src.value = rules.front().cycle.position().value;
      rules = rules.subspan(1);
    } else if (mod.kind() == module_kind::macro) {
      src.macro = true;
      src.value = m.value() * .01;
    } else if (m.on() && mod.kind() == module_kind::map) {
      src.per_note = m.input() < 2;
      if (!src.per_note) {
        src.pressure_map = m.input() == 2;
        const double level = src.pressure_map ? live.pressure : live.wheel;
        src.value = signal::map_value(m, 127 * level);
      }
    } else if (mod.kind() == module_kind::variation || is_motion_target(mod.kind())) {
      src.per_note = m.on();
    } else if (mod.kind() == module_kind::lfo && m.on()) {
      src.per_note = m.clock() == 1 || m.clock() == 2;
      if (!src.per_note) {
        src.phase = global_cycle(m, time);
        src.value = signal::lfo(m, src.phase);
      }
    }
  }
  for (const auto& part : patch.listened_parts()) {
    for (const auto& listener : part.listeners) {
      sampled[listener.slot].value = listener.settings.base.on() ? listener.state.value : 0;
    }
  }
}

void motion::apply(
    voice& v, const program& patch, const render_time& time, double pitch
) const noexcept {
  const double age = (time.midpoint() - v.start) / time.rate;

  auto& controls = v.controls;
  auto& clock = controls.key;
  clock.age = age * 1000;
  clock.gate = 1000. * (v.playing.gate - v.start) / time.rate;
  clock.beats.advance(time, clock.age, clock.gate);
  controls.input(ids::key) = signal::unit((pitch - 24) / 72);
  controls.input(ids::damp) = v.fade.damping(time.first);
  live.apply(controls, v.playing.pressure);

  const auto& plan = patch.modulation();
  for (const unsigned i : plan.order) {
    auto& value = controls.custom(i);
    const auto& src = sampled[i];
    if (!src.local(v.playing.pressure.has_value())) {
      value = src.macro && controls.held[i] ? v.locks[i] : src.value;
      v.cycles[i] = src.phase;
      continue;
    }

    const auto& mod = patch.settings().modulators[i];
    const auto& m = mod.base;
    if (mod.kind() == module_kind::map) {
      double x = m.input() == 0 ? pitch : v.playing.trigger.velocity;
      if (src.pressure_map) {
        x = 127 * controls.input(ids::pressure);
      }
      value = signal::map_value(m, x);
    } else if (mod.kind() == module_kind::variation) {
      value = .01 * m[variation_cells[v.variation_step(m)]];
    } else if (mod.kind() == module_kind::combine) {
      value = plan.nodes[i].combined(controls);
    } else if (is_envelope(mod.kind())) {
      value = plan.nodes[i].envelope(controls, controls.key);
    } else if (m.clock() == 2) {
      value = capture(v, i, mod);
    } else {
      v.cycles[i] = age * m.rate();
      value = signal::lfo(m, v.cycles[i]);
    }
  }
}

void motion::apply(
    modulation_frame& tail, const modulation_plan& plan, std::optional<double> pressure
) const noexcept {
  // keep the final strike values, while performance and clocks remain live.
  live.apply(tail, pressure);
  for (const unsigned i : plan.order) {
    if (!sampled[i].local(pressure.has_value())) {
      if (!sampled[i].macro || !tail.held[i]) {
        tail.custom(i) = sampled[i].value;
      }
    } else if (plan.nodes[i].spec().kind() == module_kind::combine) {
      tail.custom(i) = plan.nodes[i].combined(tail);
    }
  }
}

} // namespace knf::player
