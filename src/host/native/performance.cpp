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

void performance::apply_parameters() noexcept {
  for (const auto& p : active->parameters) {
    if (p.node) {
      synth->set(p.current());
    }
  }
}

void performance::audition(
    std::unique_ptr<player::program>& trial, audition_scope scope
) noexcept {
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

void performance::end_audition() noexcept {
  if (listening == audition_scope::none) {
    return;
  }
  active->graph = synth->install(std::move(active->graph), false);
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

unsigned performance::apply_binding(const parameter::binding& binding) noexcept {
  for (const auto& p : active->parameters) {
    if (p.value != binding) {
      continue;
    }
    // the producer may already have published a later point in the drag.
    // read the current value without writing an older one back to the cell.
    if (synth && listening != audition_scope::sound && !synth->set(p.current())) {
      return 0;
    }
    return p.id;
  }
  return 0;
}

bool performance::set(unsigned id, double value) noexcept {
  for (auto& p : active->parameters) {
    if (p.id != id) {
      continue;
    }
    if (!p.node || !accepts(*p.field, value)) {
      return false;
    }
    // a different sound can assign unrelated controls to the same lane.
    // keep recording automation into the original until the choice is made.
    if (synth && listening != audition_scope::sound &&
        !synth->set({p.node, p.port, stroke::shared, value})) {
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
