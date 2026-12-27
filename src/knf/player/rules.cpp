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
    return layer.data.pad == pad && (!except || id != except) && !layer.input();
  });
}
} // namespace

bool instrument::direct(node_id pad, node_id except) const noexcept {
  return has_direct(*loaded, pad, except);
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
    if (rule.settings.base.on() && rule.uses_midi()) {
      control_end = now;
      replay({.trigger = key, .rule = rule.settings.id});
      if (events) {
        events->struck(key, rule.settings.id);
      }
    }
  }
  return routed;
}

void instrument::replay(const key_state& key, int position) noexcept {
  const auto& note = key.trigger;
  const auto* pad = note.pad ? loaded->find_pad(note.pad) : nullptr;
  if (note.pad && !pad) {
    return;
  }
  const auto* event = key.automatic || note.preview
                          ? loaded->find_step(note.preview ? note.preview : note.id)
                          : nullptr;
  const double phase = (key.automatic ? clock.position : now) / rate;
  const strike hit{key, event, pad, phase};

  const auto [fresh, accepted] = notes.start(hit, loaded->sound.output.base, now, rate);
  initialize(fresh);
  if (accepted && position >= 0) {
    played.start(key, now, position);
  }
}

void instrument::release_rule(node_id rule, std::optional<node_id> pad) noexcept {
  notes.release_rule(rule, now, pad);
  played.release(rule, now, pad);
}

void instrument::end_cycle(repeat_rule& rule, std::optional<beat_span> at) noexcept {
  if (!rule.pass_open) {
    return;
  }

  // a key-up or host loop can arrive on the wrap before the next tick.
  const bool complete = at && rule.cycle.wrap_due(rule.settings.base, *at);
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
      rule.cycle.seek(rule.settings.base, beats());
      control_end = now;
    }
  }
}

unsigned instrument::trigger_rules(unsigned frames) noexcept {
  if (loaded->repeats.empty()) {
    return frames;
  }
  const auto time = beats();
  for (auto& rule : loaded->repeats) {
    if (!rule.follows(notes.inputs())) {
      continue;
    }
    const auto change = rule.cycle.tick(rule.settings, time);
    frames = rule.cycle.available(time, frames);
    if (!rule.plays_notes()) {
      continue;
    }

    if (change.release) {
      release_rule(rule.settings.id);
    }
    if (change.first_step) {
      played.cycle(
          rule.settings.id, now, rule.pass_open ? cycle_phase::wrap : cycle_phase::start
      );
      rule.pass_open = true;
    }
    if (change.hit) {
      const unsigned count = rule.select(notes.inputs(), selected);
      for (const auto& key : std::span(selected).first(count)) {
        replay(key, rule.cycle.position().step);
      }
    }
  }
  return frames;
}
} // namespace knf::player
