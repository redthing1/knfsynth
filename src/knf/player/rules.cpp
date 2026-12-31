#include "knf/player/instrument.hpp"

#include <algorithm>

namespace knf::player {
namespace {
bool has_direct(const program& graph, node_id pad, node_id except = 0) noexcept {
  if (graph.rules().empty()) {
    return true;
  }
  return std::any_of(graph.parts().begin(), graph.parts().end(), [&](const auto& layer) {
    const auto id = layer.data.rule;
    return (!except || id != except) && layer.origin() == voice_origin{pad, 0};
  });
}
} // namespace

bool instrument::direct(node_id pad, node_id except) const noexcept {
  return has_direct(*loaded, pad, except);
}

bool instrument::clocked_input() const noexcept {
  return std::ranges::any_of(loaded->repeats, &repeat_rule::drives_sound);
}

void instrument::resume_direct(const program* previous, node_id disabled) noexcept {
  auto keys = notes.inputs();
  if (loaded->sound.output.base.mode() && loaded->sound.pads.empty() && !keys.empty()) {
    keys = keys.last(1);
  }
  for (const auto& key : keys) {
    const auto pad = key.trigger.pad;
    const bool had_direct = previous ? has_direct(*previous, pad) : direct(pad, disabled);
    if (!had_direct && direct(pad)) {
      replay(key);
    }
  }
}

bool instrument::receive(note key) noexcept {
  bool routed = false;
  for (const auto& rule : loaded->repeats) {
    if (!rule.reserves(key)) {
      continue;
    }
    // the channel stays private even during a comparison with the steps.
    routed = true;
    if (rule.settings.base.on() && rule.uses_midi() && rule.accepts(key.input())) {
      control_end = now;
      replay({.trigger = key, .rule = rule.settings.id});
      if (events) {
        events->struck(key, rule.settings.id);
      }
    }
  }
  return routed;
}

// the played row already has the transposed pitch, stroke and final velocity.
// this key belongs only to the editor. it must never start another cycle.
void instrument::audition_repeat(note hit, unsigned step) noexcept {
  for (const auto& rule : loaded->repeats) {
    if (rule.settings.id != hit.preview) {
      continue;
    }
    const auto& settings = rule.settings.base;
    if (!settings.on() || !rule.plays_notes() || !rule.accepts(hit.input()) ||
        step > settings.length()) {
      return;
    }
    const auto& grid = drawing_as<repeat_grid>(rule.settings.drawing);
    if (grid[step - 1].action != articulation::hit) {
      return;
    }

    const auto pitch = hit.key;
    hit.preview = 0;
    if (const auto* pad = loaded->find_pad(hit.pad)) {
      hit.key = int(pad->settings.base.note());
    }
    key_state key{.trigger = hit, .owner = key_owner::audition, .rule = rule.settings.id};
    key.transpose(pitch - hit.key);
    control_end = now;
    replay(key, &rule, step);
    return;
  }
}

void instrument::replay(
    const key_state& key, const repeat_rule* rule, unsigned repeat_step
) noexcept {
  const auto& note = key.trigger;
  const auto* pad = note.pad ? loaded->find_pad(note.pad) : nullptr;
  if (note.pad && !pad) {
    return;
  }
  const auto* event = key.from_pattern() || note.preview
                          ? loaded->find_step(note.preview ? note.preview : note.id)
                          : nullptr;
  const double phase = (key.from_pattern() ? clock.position : now) / rate;
  const strike hit{key, pad, phase};

  const auto [fresh, accepted] = notes.start(hit, loaded->sound.output.base, now, rate);
  initialize(fresh, event);
  if (rule && accepted) {
    if (fresh) {
      // the generated attack can override a value on the incoming key.
      const auto& grid = drawing_as<repeat_grid>(rule->settings.drawing);
      fresh->repeat_step =
          repeat_step ? repeat_step : unsigned(rule->cycle.position().step + 1);
      fresh->hold(loaded->sound.modulators, grid[fresh->repeat_step - 1].holds);
    }
    if (key.owner != key_owner::audition) {
      played.start(key, now, rule->cycle.position());
    }
  }
}

void instrument::release_rule(node_id rule, std::optional<pad_stroke> input) noexcept {
  notes.release_rule(rule, now, input);
  played.release(rule, now, input);
}

void instrument::change_strokes(const path& layer) noexcept {
  control_end = now;
  auto& rule = *layer.rule;
  for (const auto& target : rule.targets()) {
    if (target.input.pad == layer.data.pad && !target.enabled) {
      release_rule(rule.settings.id, target.input);
    }
  }

  end_cycle(rule);
  if (!rule.follows(notes.inputs())) {
    rule.cycle = {};
  }
}

void instrument::end_cycle(repeat_rule& rule, std::optional<beat_span> at) noexcept {
  if (!rule.pass_open) {
    return;
  }

  // a key-up or host loop can arrive on the wrap before the next tick.
  const bool complete = at && rule.cycle.wrap_due(rule.settings, *at);
  played.cycle(rule.settings.id, now, complete ? cycle_phase::finish : cycle_phase::cancel);
  rule.pass_open = false;
}

void instrument::expire_inputs() noexcept {
  const auto before = notes.inputs().size();
  notes.expire(loaded->sound.output.base, now, rate);
  if (before == notes.inputs().size()) {
    return;
  }
  played.expire(notes.inputs(), now);
  for (auto& rule : loaded->repeats) {
    if (!rule.follows(notes.inputs())) {
      end_cycle(rule, beats());
      rule.cycle = {};
    }
  }
}

beat_span instrument::beats() const noexcept {
  const auto preview = clock.running ? std::optional{clock.position} : std::nullopt;
  return project.window(now, rate, loaded->sequence.clock.base.bpm(), preview);
}

void instrument::align_rules(beat_span previous) noexcept {
  for (auto& rule : loaded->repeats) {
    if (rule.settings.base.clock()) {
      if (rule.plays_notes()) {
        release_rule(rule.settings.id);
      }
      end_cycle(rule, previous);
      rule.cycle.seek(rule.settings, beats());
      control_end = now;
    }
  }
}

void instrument::advance_rules(unsigned frames) noexcept {
  const auto time = beats();
  const auto elapsed = time.elapsed(frames);
  played.advance(elapsed);
  for (auto& rule : loaded->repeats) {
    if (rule.drives_sound()) {
      rule.cycle.advance(elapsed);
    } else if (rule.follows(notes.inputs())) {
      rule.cycle.follow(rule.settings, time, frames);
    }
  }
}

unsigned instrument::trigger_rules(unsigned frames) noexcept {
  if (loaded->repeats.empty()) {
    return frames;
  }
  const auto time = beats();
  const auto inputs = notes.inputs();
  // the first live key takes over the entire preview, so clocks never
  // have to print an audition and a played chord in the same pass.
  const bool audition = !inputs.empty() && inputs.front().owner == key_owner::audition;
  for (auto& rule : loaded->repeats) {
    if (!rule.drives_sound() || !rule.follows(inputs)) {
      continue;
    }
    const bool plays = rule.plays_notes();
    const auto change = rule.cycle.tick(rule.settings, time, plays);
    frames = rule.cycle.available(time, frames);
    if (!plays) {
      continue;
    }

    if (change.release) {
      release_rule(rule.settings.id);
    }
    if (change.first_step && !audition) {
      played.cycle(
          rule.settings.id, now, rule.pass_open ? cycle_phase::wrap : cycle_phase::start
      );
      rule.pass_open = true;
    }
    if (change.hit) {
      const unsigned count = rule.select(inputs, selected);
      for (const auto& key : std::span(selected).first(count)) {
        replay(key, &rule);
      }
    }
  }
  return frames;
}
} // namespace knf::player
