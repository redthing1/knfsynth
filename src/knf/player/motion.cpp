#include "knf/dsp/contour.hpp"
#include "knf/dsp/signal.hpp"
#include "knf/player/render.hpp"

namespace knf::player {
namespace {

double beat_step(double beat, const control_values& m) noexcept {
  return step_grid{m.swing()}.index(beat / tempo::period_beats(m));
}

double global_cycle(
    const control_values& m, const render_time& time, lfo_time& running
) noexcept {
  switch (lfo_clock(m.clock())) {
  case lfo_clock::beat:
    return time.beat / tempo::period_beats(m);
  case lfo_clock::song:
    return time.song_seconds * m.rate();
  default:
    return time.midpoint() * m.rate() / time.rate + running.correction(m.rate(), time);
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

double song_position(
    const control_values& m, const contour_shape& line, double beat, double seconds
) noexcept {
  const double ms = m.sync() ? beat * (60000. / catalog::reference_bpm) : seconds * 1000.;
  return signal::contour_position(
      ms / m.time(), line.held[line.loop].at, contour_mode(m.mode())
  );
}

void motion_memory::advance(unsigned index, const control_values& m) noexcept {
  next_step = std::uint8_t(index + 1);
  const int shift = int(std::floor(m.shift() + .5));
  marker = dsp::shifted_step(index, unsigned(m.slots()), shift);
}

void motion_memory::follow_beat(double beat, const control_values& m) noexcept {
  // Follow the song through seeks and count-ins. Latch Shift at each boundary.
  const unsigned count = unsigned(m.slots());
  const double tick = std::fmod(beat_step(beat, m), count);
  const auto index = unsigned(tick < 0 ? tick + count : tick);
  if (next_step != index + 1 || marker >= count) {
    advance(index, m);
  }
}

double motion_memory::step(
    module_view source, const render_time& time, const control_values* base, motion_hit hit
) noexcept {
  if (at == time.first) {
    return value;
  }
  const auto& m = source.values;
  if (has_hit_clock(m.kind())) {
    const auto next = m.kind() == module_kind::contour ? m.mode() : m.clock();
    if (clock != next) {
      *this = {};
      clock = std::uint8_t(next);
    }
  }
  const bool fresh = at < 0;
  const auto elapsed = fresh ? time.until - time.first : time.first - at;
  at = time.first;
  // A stroke belongs to this key. All parts see it together on the next
  // control tick, even if the host split the preceding tick into buffers.
  if (reads_hits(m)) {
    accent = pending;
    accent.include(hit);
    pending = {};
    if (accent.strength > 0) {
      edge.fired = time.first;
    }
    pattern = dsp::hit_pattern(m);
  } else if (reads_trigger(m)) {
    edge.crosses(m, time.first, time.rate);
  }
  if (m.kind() == module_kind::steps) {
    const unsigned count = unsigned(m.slots());
    if (reads_beat(m)) {
      follow_beat(time.beat, m);
    } else if (edge.fired == time.first) {
      // Simultaneous hits share one advance.
      const unsigned next = next_step < count ? next_step : 0;
      advance(reads_hits(m) && m.order() ? accent.index % count : next, m);
    } else if (marker >= count) {
      marker = 0;
      next_step = 1;
    }
    value = marker < 0 ? 0 : m[step_cells[unsigned(marker)]] * .01;
    return value;
  }
  if (m.kind() == module_kind::contour) {
    const auto& line = drawing_as<contour_shape>(source.drawing);
    const auto mode = contour_mode(m.mode());
    if (song_contour(m)) {
      marker = song_position(m, line, time.beat, time.song_seconds);
    } else if (edge.fired == time.first) {
      marker = 0;
    } else if (edge.fired < 0) {
      return 0;
    } else {
      const double ms =
          m.sync() ? -time.pulse.elapsed(-double(elapsed)) * (60000. / catalog::reference_bpm)
                   : elapsed * 1000. / time.rate;
      marker = std::min(1., marker + ms / m.time());
    }
    value = signal::contour_level(line, marker, mode);
    return value;
  }
  const bool strength = reads_hits(m) && m.input();
  const double input = strength ? signal::unit(accent.strength) : m.level() * .01;
  if (fresh && base) {
    value = strength ? 0 : base->level() * .01;
  }
  if (m.kind() == module_kind::slew) {
    const double ms = input > value ? m.a() : m.r();
    signal::smooth(value, input, signal::response_step(time.rate / elapsed, ms));
  } else if (reads_beat(m)) {
    const double beat = beat_step(time.beat, m);
    if (fresh || beat != marker) {
      value = input;
    }
    marker = beat;
  } else if (reads_trigger(m)) {
    if (edge.fired == time.first) {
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
        return id == ids::pressure ? finger : id != ids::wheel && id != ids::stackIndex;
      }
      return slot - input_count < count && local[slot - input_count];
    });
  }
  if (node.remembers_input()) {
    control_values current;
    const auto input = node.read(current, stroke::shared, frame);
    auto& state = local[i] ? frame.history[i] : shared[i];
    const bool observe = reads_trigger(m) && state.at != time.first;
    frame.custom(i) = state.step(input, time, &m);
    if (observe) {
      const bool fired = state.edge.fired == time.first;
      const double peak =
          reads_hits(m) ? state.accent.strength : dsp::trigger::input(input.values) * .01;
      triggers[i].observe(peak, fired);
    }
    if (!local[i]) {
      frame.history[i] = state;
    }
  } else {
    if (m.kind() == module_kind::steps && frame.history[i].clock) {
      frame.history[i] = {};
    }
    frame.custom(i) = node.transform(frame);
  }
  return true;
}

void motion::panic() noexcept {
  shared = {};
  triggers = {};
  wheel = {};
  aftertouch = {};
}

void motion::expression(
    modulation_frame& frame, std::optional<double> finger, double correction
) const noexcept {
  frame.input(ids::wheel) = live.wheel;
  frame.offset(ids::wheel) = wheel_offset;
  frame.input(ids::pressure) = finger.value_or(live.pressure);
  frame.offset(ids::pressure) = finger ? correction : pressure_offset;
}

void motion::sample(
    const program& patch, const render_time& time, channel_controls input
) noexcept {
  live = input;
  wheel_offset = wheel.correction(time, input.wheel);
  pressure_offset = aftertouch.correction(time, input.pressure);
  count = 0;
  has_memory = false;
  bool has_positions = false;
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
      const auto clock = lfo_clock(m.clock());
      src.per_note = clock == lfo_clock::restart || clock == lfo_clock::strike ||
                     clock == lfo_clock::voice;
      if (clock == lfo_clock::voice || !src.per_note) {
        src.phase = global_cycle(m, time, running[i]);
      }
      if (!src.per_note) {
        src.value = signal::lfo(m, src.phase);
      }
    }
    const auto& node = patch.modulation().nodes[i];
    has_positions |= node.varies_by_member();
    if (node.remembers_input()) {
      has_memory = true;
      keyed[i] = reads_hits(m) || (mod.kind() == module_kind::hold && m.clock() == 2);
      if (!m.on()) {
        shared[i] = {};
      }
    } else {
      if (has_hit_clock(mod.kind())) {
        shared[i] = {};
      }
      keyed[i] = src.per_note && !node.transforms_input();
      touch[i] = src.pressure_map;
    }
  }
  for (const auto& mix : patch.listened_mixes()) {
    for (const auto& listener : mix.listeners) {
      sampled[listener.slot].value = listener.settings.base.on() ? listener.state.value : 0;
    }
  }
  // The schedule reserves only possible part clocks. A contour switched
  // to Scan or Trigger follows its input, which may be shared by the chord.
  const auto& plan = patch.modulation();
  per_part.reset();
  per_member.reset();
  if (has_positions || !plan.memories.empty()) {
    for (const unsigned i : plan.order) {
      const auto& node = plan.nodes[i];
      const auto& m = node.spec().base;
      if (!is_motion_target(m.kind()) || !m.on()) {
        continue;
      }
      // the same movement can serve an ordinary part and a stack.
      // only enabled links make the latter need a separate clock.
      if (node.varies_by_member()) {
        per_member[i] = node.follows_last([&](unsigned j) {
          return j == stack_slot ||
                 (j >= input_count && j < input_count + count && per_member[j - input_count]);
        });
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
  controls.per_member = per_member;
  auto& clock = controls.key;
  clock.age = age * 1000;
  clock.gate = 1000. * (v.playing.gate - v.start) / time.rate;
  clock.beats.advance(time, clock.age, clock.gate);
  controls.input(ids::key) = signal::key_position(pitch);
  controls.input(ids::damp) = v.fade.damping(time.first);
  expression(controls, v.playing.pressure, v.pressure.correction(time, v.playing.pressure));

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
    if (mod.kind() == module_kind::contour && !plan.nodes[i].remembers_input()) {
      controls.history[i] = {};
    }
    if (mod.kind() == module_kind::map) {
      double x = m.input() == 0 ? pitch : v.playing.trigger.velocity;
      if (src.pressure_map) {
        x = 127 * controls.input(ids::pressure);
      }
      value = signal::map_value(m, x);
    } else if (mod.kind() == module_kind::variation) {
      value = .01 * m[step_cells[v.variation_step(m)]];
    } else if (transform(plan.nodes[i], i, controls, local, finger, time)) {
      continue;
    } else if (is_envelope(mod.kind())) {
      value = plan.nodes[i].envelope(controls, controls.key);
    } else if (lfo_clock(m.clock()) == lfo_clock::strike) {
      value = capture(v, i, mod);
    } else {
      // a free clock for each finger. spread the repeating shapes around
      // a turn and put random walks on distant parts of the same sequence.
      constexpr double stride = 65536.61803398875;
      if (lfo_clock(m.clock()) == lfo_clock::voice) {
        v.cycles[i] = src.phase + stride * v.held_slot;
      } else {
        v.cycles[i] = age * m.rate() + v.restarted[i].correction(m.rate(), time, v.start);
      }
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
  expression(tail, pressure);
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
