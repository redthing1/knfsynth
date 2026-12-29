#include "knf/dsp/contour.hpp"
#include "knf/dsp/signal.hpp"
#include "knf/player/render.hpp"

namespace knf::player {
namespace {

double trigger_input(const control_values& m) noexcept {
  return m.kind() == module_kind::hold ? m.trigger() : m.seek();
}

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

bool motion_memory::crosses(const control_values& m, const render_time& time) noexcept {
  const double input = trigger_input(m);
  if (input < .8 * m.threshold()) {
    armed = true;
  }
  if (!armed || input < m.threshold()) {
    return false;
  }
  // Consume an edge during the gap, even when it stays high past the end.
  armed = false;
  if (fired >= 0 && time.first - fired < m.gap() * .001 * time.rate) {
    return false;
  }
  fired = time.first;
  return true;
}

double motion_memory::step(
    module_view source, const render_time& time, const control_values* base
) noexcept {
  if (at == time.first) {
    return value;
  }
  const auto& m = source.values;
  if (m.kind() == module_kind::hold && clock != m.clock()) {
    *this = {};
    clock = unsigned(m.clock());
  }
  const bool fresh = at < 0;
  const auto elapsed = fresh ? time.until - time.first : time.first - at;
  at = time.first;
  if (m.kind() == module_kind::contour) {
    if (crosses(m, time)) {
      marker = 0;
    } else if (fired < 0) {
      return 0;
    } else {
      const double ms =
          m.sync() ? -time.pulse.elapsed(-double(elapsed)) * (60000. / catalog::reference_bpm)
                   : elapsed * 1000. / time.rate;
      marker = std::min(1., marker + ms / m.time());
    }
    value = signal::contour_level(
        drawing_as<contour_shape>(source.drawing), marker, contour_mode::trigger
    );
    return value;
  }
  const double input = m.level() * .01;
  if (fresh && base) {
    value = base->level() * .01;
  }
  if (m.kind() == module_kind::slew) {
    const double ms = input > value ? m.a() : m.r();
    signal::smooth(value, input, signal::response_step(time.rate / elapsed, ms));
  } else if (clock == 0) {
    const double beat = std::floor(time.beat / tempo::period_beats(m));
    if (fresh || beat != marker) {
      value = input;
    }
    marker = beat;
  } else if (clock == 1) {
    if (crosses(m, time)) {
      value = input;
    }
  } else if (fresh) {
    value = input;
  }
  return value;
}

bool motion::transform(
    const target& node,
    unsigned i,
    modulation_frame& frame,
    mask& local,
    bool finger,
    const render_time& time
) noexcept {
  const auto& m = node.spec().base;
  if (!node.transforms_input()) {
    return false;
  }
  // Follow the input graph through Combine, drawn curves and via sources.
  // The wheel and a drum follower keep moving when a new note arrives.
  // A velocity, held macro or finger pressure belongs to just that note.
  if (has_memory) {
    local[i] = local[i] || node.follows_last([&](unsigned slot) {
      if (slot < input_count) {
        const auto id = ids::inputs[slot];
        return id == ids::pressure ? finger : id != ids::wheel;
      }
      return slot - input_count < count && local[slot - input_count];
    });
  }
  if (node.remembers_input()) {
    control_values current;
    const auto input = node.read(current, stroke::shared, frame);
    auto& state = local[i] ? frame.history[i] : shared[i];
    frame.custom(i) = state.step(input, time, &m);
    if (reads_trigger(m)) {
      auto& meter = triggers[i];
      meter.peak = std::max(meter.peak, trigger_input(input.values) * .01);
      meter.fired |= state.fired == time.first;
    }
    if (!local[i]) {
      frame.history[i] = state;
    }
  } else {
    frame.custom(i) = node.transform(frame);
  }
  return true;
}

void motion::sample(
    const program& patch, const render_time& time, channel_controls input
) noexcept {
  live = input;
  count = 0;
  has_memory = false;
  keyed.reset();
  touch.reset();
  auto rules = patch.rules();
  for (const auto& mod : patch.settings().modulators) {
    const auto i = count++;
    auto& src = sampled[i];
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
    const auto& node = patch.modulation().nodes[i];
    if (node.remembers_input()) {
      has_memory = true;
      keyed[i] = mod.kind() == module_kind::hold && m.clock() == 2;
      if (!m.on()) {
        shared[i] = {};
      }
    } else {
      if (mod.kind() == module_kind::contour) {
        shared[i] = {};
      }
      keyed[i] = src.per_note && !node.transforms_input();
      touch[i] = src.pressure_map;
    }
  }
  for (const auto& part : patch.listened_parts()) {
    for (const auto& listener : part.listeners) {
      sampled[listener.slot].value = listener.settings.base.on() ? listener.state.value : 0;
    }
  }
  // The schedule reserves only possible part clocks. A contour switched
  // to Scan or Trigger follows its input, which may be shared by the chord.
  const auto& plan = patch.modulation();
  per_part.reset();
  if (!plan.memories.empty()) {
    for (const unsigned i : plan.order) {
      const auto& node = plan.nodes[i];
      const auto& m = node.spec().base;
      if (!m.on()) {
        continue;
      }
      if (node.transforms_input()) {
        per_part[i] = node.follows_last([&](unsigned j) {
          return j >= input_count && j < input_count + count && per_part[j - input_count];
        });
      } else if (is_envelope(m.kind())) {
        per_part[i] = m.clock();
      }
    }
  }
}

void motion::apply(
    voice& v, const program& patch, const render_time& time, double pitch
) noexcept {
  const double age = (time.midpoint() - v.start) / time.rate;

  auto& controls = v.controls;
  controls.per_part = per_part;
  auto& clock = controls.key;
  clock.age = age * 1000;
  clock.gate = 1000. * (v.playing.gate - v.start) / time.rate;
  clock.beats.advance(time, clock.age, clock.gate);
  controls.input(ids::key) = signal::unit((pitch - 24) / 72);
  controls.input(ids::damp) = v.fade.damping(time.first);
  live.apply(controls, v.playing.pressure);

  const auto& plan = patch.modulation();
  const bool finger = v.playing.pressure.has_value();
  auto local = keyed | controls.held | (finger ? touch : mask{});
  for (const unsigned i : plan.order) {
    auto& value = controls.custom(i);
    const auto& src = sampled[i];
    if (!src.local(finger)) {
      value = src.macro && controls.held[i] ? v.locks[i] : src.value;
      v.cycles[i] = src.phase;
      if (has_memory) {
        controls.history[i] = {};
      }
      continue;
    }

    const auto& mod = patch.settings().modulators[i];
    const auto& m = mod.base;
    if (mod.kind() == module_kind::contour && !triggered_contour(m)) {
      controls.history[i] = {};
    }
    if (mod.kind() == module_kind::map) {
      double x = m.input() == 0 ? pitch : v.playing.trigger.velocity;
      if (src.pressure_map) {
        x = 127 * controls.input(ids::pressure);
      }
      value = signal::map_value(m, x);
    } else if (mod.kind() == module_kind::variation) {
      value = .01 * m[variation_cells[v.variation_step(m)]];
    } else if (transform(plan.nodes[i], i, controls, local, finger, time)) {
      continue;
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
    modulation_frame& tail,
    const modulation_plan& plan,
    std::optional<double> pressure,
    const render_time& time
) noexcept {
  // keep the final strike values, while performance and clocks remain live.
  live.apply(tail, pressure);
  const bool finger = pressure.has_value();
  auto local = keyed | tail.held | (finger ? touch : mask{});
  for (const unsigned i : plan.order) {
    if (!sampled[i].local(finger)) {
      if (!sampled[i].macro || !tail.held[i]) {
        tail.custom(i) = sampled[i].value;
      }
    } else {
      transform(plan.nodes[i], i, tail, local, finger, time);
    }
  }
}

} // namespace knf::player
