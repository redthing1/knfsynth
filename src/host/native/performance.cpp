#include "host/native/session.hpp"

namespace knf::host {
void performance::use(sound& next) noexcept {
  const bool restart = next.stamp.preset != generation;
  if (restart) {
    keys.reset();
    physical = {};
  }
  generation = next.stamp.preset;
  active = &next;

  // leave the old graph in this offer for destruction on the main thread.
  next.graph = synth->install(std::move(next.graph), restart, next.phases);
  listening = audition_scope::none;
  apply_parameters();
}

bool performance::apply(const parameter& lane, double actual) noexcept {
  if (!synth || listening == audition_scope::sound) {
    return true;
  }
  if (listening == audition_scope::parts) {
    // a replacement may use the same node and port index for a different control.
    // keep the change on the original, ready for the return from audition.
    const auto* target = synth->current()->find(lane.node);
    if (!target || port(target->kind(), lane.field->key) != lane.field) {
      return true;
    }
  }
  return synth->set({lane.node, lane.port, stroke::shared, actual});
}

void performance::apply_parameters() noexcept {
  for (const auto& p : active->parameters) {
    if (p.node) {
      apply(p, p.read());
    }
  }
}

void performance::audition(
    std::unique_ptr<player::program>& trial, audition_scope scope
) noexcept {
  if (listening == audition_scope::settings) {
    end_audition();
  }
  // the selected sound keeps its document and parameter bindings. borrow
  // the retirement slot to hold the original graph while listening.
  trial = synth->install(std::move(trial), false);
  if (listening == audition_scope::none) {
    trial.swap(active->graph);
  }
  listening = scope;
  if (listening == audition_scope::parts) {
    apply_parameters();
  }
}

void performance::apply(audition_edits::sequence& edits) noexcept {
  for (auto& edit : edits) {
    if (auto* value = std::get_if<player::edit>(&edit)) {
      synth->set(*value);
    } else {
      std::get<drawing_edit>(edit).apply(*synth);
    }
  }
}

void performance::audition(audition_edits& edits) noexcept {
  if (edits.restore) {
    if (listening != audition_scope::none && listening != audition_scope::settings) {
      return;
    }
    // each candidate supplies a direct return to the selected sound. the
    // previous drawings travel back in the command for main-thread disposal.
    active->original_settings.swap(*edits.restore);
    listening = audition_scope::settings;
  } else if (listening != audition_scope::parts) {
    return;
  }
  apply(edits.values);
}

void performance::end_audition() noexcept {
  if (listening == audition_scope::none) {
    return;
  }
  if (listening == audition_scope::settings) {
    // exchanged drawings stay with this sound until the next audition
    // takes them back or the main thread retires the sound.
    apply(active->original_settings);
  } else {
    active->graph = synth->install(std::move(active->graph), false);
  }
  listening = audition_scope::none;
  apply_parameters();
}

void performance::restore_expression() noexcept {
  synth->pitch_bend(physical.bend);
  synth->aftertouch(physical.pressure);
  synth->mod_wheel(physical.wheel);
}

void performance::reset() noexcept {
  keys.reset();
  physical = {};
  synth->reset();
}

const parameter* performance::apply_binding(const parameter::binding& binding) noexcept {
  for (const auto& p : active->parameters) {
    if (p.value != binding) {
      continue;
    }
    // the producer may already have published a later point in the drag.
    // read the current value without writing an older one back to the cell.
    if (!apply(p, p.read())) {
      return nullptr;
    }
    return &p;
  }
  return nullptr;
}

bool performance::set(unsigned id, double position) noexcept {
  for (auto& p : active->parameters) {
    if (p.id != id) {
      continue;
    }
    if (!p.node || !accepts(p.domain(), position)) {
      return false;
    }
    const double value = p.from_host(position);

    if (!apply(p, value)) {
      return false;
    }
    p.write(value);
    return true;
  }
  return false;
}

void performance::play(std::span<const player::key_action> actions) noexcept {
  using action = player::key_action::kind;
  for (const auto& e : actions) {
    switch (e.type) {
    case action::press:
      synth->note_on(
          {.id = e.handle, .key = e.pitch, .velocity = int(e.value), .channel = e.channel}
      );
      break;
    case action::release:
      synth->note_off(e.handle);
      break;
    case action::cut:
      synth->note_off(e.handle, true);
      break;
    case action::key_pressure:
      synth->key_pressure(e.handle, e.value);
      break;
    case action::clear_pressure:
      synth->key_pressure(e.handle, std::nullopt);
      break;
    case action::key_sustain:
      synth->key_sustain(e.handle);
      break;
    case action::key_tuning:
      synth->key_tuning(e.handle, e.value);
      break;
    case action::pressure:
      physical.pressure = e.value / 127.;
      synth->aftertouch(physical.pressure);
      break;
    case action::wheel:
      physical.wheel = e.value / 127.;
      synth->mod_wheel(physical.wheel);
      break;
    case action::bend:
      physical.bend = e.value;
      synth->pitch_bend(physical.bend);
      break;
    }
  }
}

} // namespace knf::host
