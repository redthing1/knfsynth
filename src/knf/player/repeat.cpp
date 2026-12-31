#include "knf/player/repeat.hpp"

#include <algorithm>
#include <cmath>

namespace knf::player {
namespace {
unsigned wrap(frame index, unsigned length) noexcept {
  const auto at = index % length;
  return unsigned(at < 0 ? at + length : at);
}

double period(const control_values& settings) noexcept {
  return catalog::repeat_beats[unsigned(settings.division())];
}

double swing(const control_values& settings, frame i) noexcept {
  return i % 2 ? settings.swing() * .01 : 0.;
}

double width(const control_values& m, frame step) noexcept {
  return period(m) * (1 + swing(m, step + 1) - swing(m, step));
}

// both ends move against the same swung span, so adjacent edges cannot cross.
double displacement(const control_values& m, frame step, int offset) noexcept {
  return offset * .01 * width(m, offset < 0 ? step - 1 : step);
}

unsigned pick_keys(
    std::span<key_state> keys, const repeat_step& hit, const control_values& m, frame cursor
) noexcept {
  const auto count = unsigned(keys.size());
  key_order order;
  unsigned index;

  // a rank clamps to the available chord. only the running order wraps.
  if (const auto* rank = std::get_if<int>(&hit.pick)) {
    order = *rank > 0 ? key_order::up : key_order::down;
    index = std::min(unsigned(std::abs(*rank)), count) - 1;
  } else {
    const auto* pick = std::get_if<key_order>(&hit.pick);
    order = pick ? *pick : key_order(unsigned(m.order()));
    if (order == key_order::chord) {
      return count;
    }
    index = order == key_order::last
                ? count - 1
                : wrap(frame(std::floor(double(cursor) / m.advance())), count);
  }

  if (order == key_order::up || order == key_order::down) {
    std::sort(keys.begin(), keys.end(), [](const auto& a, const auto& b) {
      return a.trigger.key < b.trigger.key ||
             (a.trigger.key == b.trigger.key && a.trigger.id < b.trigger.id);
    });
  }
  keys.front() = keys[order == key_order::down ? count - 1 - index : index];
  return 1;
}
} // namespace

double repeat_interval(const control_values& m, frame step, int here, int next) noexcept {
  return width(m, step) + displacement(m, step + 1, next) - displacement(m, step, here);
}

void repeat_cycle::start(const module_spec& rule, beat_span time, repeat_start mode) noexcept {
  const auto& m = rule.base;
  const auto& grid = drawing_as<repeat_grid>(rule.drawing);
  const auto length = unsigned(m.length());
  started = true;
  if (mode == repeat_start::press) {
    pending_offset = grid.front().offset;
    return;
  }

  // include the earlier swung edge, even in a negative count-in. beat waits
  // for the next edge. join chooses the nearest, breaking a tie forward.
  const double span = period(m);
  const double phase = std::clamp(time.first / span, -1e12, 1e12);
  const double late = .5 * time.step + time.input_rounding + time.tolerance();
  index = frame(std::floor(phase)) - 1;
  for (unsigned n = 0; n < 4; ++n, ++index) {
    const auto i = wrap(index, length);
    pending_offset = grid[i].offset;
    remaining =
        (index + swing(m, index) - phase) * span + displacement(m, index, pending_offset);
    const auto next = grid[(i + 1) % length].offset;
    const auto gap = repeat_interval(m, index, pending_offset, next);
    const bool nearest = remaining > -.5 * gap + time.tolerance();
    const bool ahead = remaining >= -late;
    if (mode == repeat_start::join ? nearest : ahead) {
      break;
    }
  }
}

void repeat_cycle::seek(const module_spec& rule, beat_span time) noexcept {
  if (started) {
    // a transport jump under a held chord is not a fresh press.
    *this = {};
    time.input_rounding = 0;
    start(rule, time, repeat_start::beat);
  }
}

double repeat_cycle::adjustment(const control_values& m, int offset) const noexcept {
  return displacement(m, index, offset) - displacement(m, index, pending_offset);
}

bool repeat_cycle::wrap_due(const module_spec& rule, beat_span time) const noexcept {
  if (visible.step + 1 != rule.base.length()) {
    return false;
  }
  const auto& first = drawing_as<repeat_grid>(rule.drawing).front();
  return time.due(remaining + adjustment(rule.base, first.offset));
}

double repeat_cycle::next_event() const noexcept {
  return gate ? remaining - duration * (100 - *gate) * .01 : remaining;
}

beat_action repeat_cycle::tick(const module_spec& rule, beat_span time, bool gates) noexcept {
  const auto& m = rule.base;
  const auto mode = repeat_start(unsigned(m.clock()));
  const bool join = !started && mode == repeat_start::join;
  if (!started) {
    start(rule, time, mode);
  }

  const auto& grid = drawing_as<repeat_grid>(rule.drawing);
  const auto length = unsigned(m.length());
  const auto i = wrap(index, length);
  const auto& step = grid[i];

  // move only the pending edge. dragging it past the playhead must neither
  // skip it nor replay a step we've already heard.
  const bool moved = step.offset != pending_offset;
  if (moved) {
    const double delta = adjustment(m, step.offset);
    remaining += delta;
    duration += delta;
    pending_offset = step.offset;
  }

  beat_action change;
  if (gate && time.due(next_event())) {
    change.release = true;
    gate.reset();
  }
  if (!join && !time.due(remaining)) {
    return change;
  }

  const auto j = wrap(index, m.accent_length() ? unsigned(m.accent_length()) : length);
  visible = {int(i), int(j), grid[j].accent / 127.};

  change.release |= step.action != articulation::tie;
  change.hit = step.action == articulation::hit;
  change.first_step = i == 0;

  const auto& next = grid[(i + 1) % length];
  duration = repeat_interval(m, index, step.offset, next.offset);
  if (join || (moved && remaining < 0)) {
    // a late hit gets a proportional gate up to the next grid edge.
    duration += remaining;
    remaining = 0;
  }

  gate.reset();
  if (gates && step.action != articulation::rest && next.action != articulation::tie) {
    gate = step.gate;
  }
  pending_offset = next.offset;
  remaining += duration;
  ++index;
  return change;
}

// an unused grid still needs the right phase when the player switches back.
// follow its edges without moving the control sampling points of other voices.
void repeat_cycle::follow(const module_spec& rule, beat_span time, unsigned frames) noexcept {
  while (frames) {
    tick(rule, time, false);
    const auto n = available(time, frames);
    const auto elapsed = time.elapsed(n);
    advance(elapsed);
    time.first += elapsed;
    time.step += n * time.change;
    frames -= n;
  }
}

unsigned repeat_cycle::available(beat_span time, unsigned frames) const noexcept {
  if (!started) {
    return frames;
  }
  return std::max(1u, time.before(next_event(), frames));
}

void repeat_cycle::advance(double beats) noexcept {
  if (!started) {
    return;
  }

  // carry rounding error across small callbacks. the gate and the next
  // step share this one countdown, even through tempo changes.
  const double delta = beats + correction;
  const double next = remaining - delta;
  correction = delta - (remaining - next);
  remaining = next;
}

repeat_rule::repeat_rule(const module_spec& m, const patch& sound) : settings(m) {
  routed = std::ranges::any_of(sound.routes, [&](const route& link) {
    return link.from == m.id || link.via == m.id;
  });
  for (const auto& part : sound.parts) {
    if (part.rule != m.id || find({part.pad, false})) {
      continue;
    }
    bindings.push_back({{part.pad, false}, true});
    if (part.pad) {
      bindings.push_back({{part.pad, true}, true});
      refresh(part.pad, sound.parts);
    }
  }
}

const repeat_rule::destination* repeat_rule::find(pad_stroke input) const noexcept {
  const auto found = std::ranges::find(bindings, input, &destination::input);
  return found == bindings.end() ? nullptr : &*found;
}

// each stroke can switch a part off independently. the clock follows
// that stroke only while at least one of its assigned parts is on.
bool repeat_rule::refresh(node_id pad, std::span<const part> parts) noexcept {
  bool changed = false;
  for (auto& dst : bindings) {
    if (dst.input.pad != pad) {
      continue;
    }
    const auto scope = dst.input.alternate ? stroke::alternate : stroke::main;
    const bool enabled = std::ranges::any_of(parts, [&](const auto& layer) {
      return layer.pad == pad && layer.rule == settings.id && layer.settings.values(scope).on();
    });
    changed |= dst.enabled != enabled;
    dst.enabled = enabled;
  }
  return changed;
}

bool repeat_rule::accepts(pad_stroke input) const noexcept {
  const auto* dst = find(input);
  return dst && dst->enabled;
}

bool repeat_rule::reserves(const note& key) const noexcept {
  const auto& m = settings.base;
  return key.channel && key.channel == m.channel() && find(key.input());
}

bool repeat_rule::follows(std::span<const key_state> inputs) const noexcept {
  if (!settings.base.on() || inputs.empty()) {
    return false;
  }
  // a motion-only rule follows the keyboard without triggering a part.
  return bindings.empty() || std::any_of(inputs.begin(), inputs.end(), [&](const auto& key) {
           return accepts(key.trigger.input());
         });
}

unsigned repeat_rule::select(
    std::span<const key_state> inputs, std::span<key_state> output
) const noexcept {
  const auto& pos = cycle.position();
  if (pos.step < 0 || !plays_notes()) {
    return 0;
  }
  unsigned count = 0;
  for (const auto& key : inputs) {
    if (count < output.size() && accepts(key.trigger.input())) {
      output[count++] = key;
    }
  }
  if (!count) {
    return 0;
  }

  const auto& m = settings.base;
  const auto& grid = drawing_as<repeat_grid>(settings.drawing);
  const auto& hit = grid[pos.step];

  count = pick_keys(output.first(count), hit, m, cycle.current());
  const auto accent = grid[pos.accent].accent;
  for (auto& key : output.first(count)) {
    key.rule = settings.id;
    key.transpose(hit.pitch);
    auto& note = key.trigger;
    const int scaled = (note.velocity * int(accent) + 50) / 100;
    note.velocity = m.velocity() ? int(accent) : std::clamp(scaled, 1, 127);
  }
  return count;
}
} // namespace knf::player
