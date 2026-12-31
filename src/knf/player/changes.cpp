#include "knf/player/instrument.hpp"

#include <algorithm>
#include <array>
#include <utility>

namespace knf::player {
namespace {

node_id trigger_origin(const path& layer, const source& node) noexcept {
  const auto from = node.ports.trigger_from;
  return from ? layer.sources[*from].controls.spec().id : 0;
}

bool transfer_insert(
    insert& to, insert* from, unsigned slot, auto previous, bool split = false
) noexcept {
  if (!from || slot >= from->processor.size()) {
    to.reset(slot);
    return false;
  }

  const auto old = from->controls.spec().kind();
  const auto next = to.controls.spec().kind();
  if (split) {
    to.reset(slot);
    if (old == next && is_filter(next)) {
      to.processor.follow_filter(slot, from->processor);
      to.switches[slot].gain = from->switches[slot].gain;
    }
    // no signal history moved. start the new sends at their actual levels.
    return false;
  }

  // an edited branch may have acquired a ringing processor while it was off.
  to.switches[slot] = {from->switches[slot].gain, false};
  if (old == next) {
    to.processor.inherit(slot, from->processor);
    to.alignment.inherit(slot, from->alignment);
    to.direct.inherit(slot, from->direct);
  } else if (is_filter(old) && is_filter(next)) {
    to.processor.change_filter(slot, from->processor, previous(*from));
  } else {
    to.reset(slot);
    return false;
  }
  return true;
}

// stack size may change while a note rings. keep matching slots in place
// without resizing the destination's prepared storage on the audio thread.
template <class T> void carry_slots(std::vector<T>& to, const std::vector<T>& from) noexcept {
  const auto count = std::min(to.size(), from.size());
  std::copy_n(from.begin(), count, to.begin());
  std::ranges::fill(std::span(to).subspan(count), T{});
}

struct playing_members {
  std::array<const voice*, limits::voices * limits::part_stack> notes{};
  unsigned size;

  playing_members(const path& layer, const voices& sounding) noexcept
      : size(unsigned(layer.timing.size())) {
    for (unsigned i = 0; i < sounding.size(); ++i) {
      const auto& note = sounding[i];
      if (note.playing.origin() == layer.origin()) {
        layer.each_member(note, [&](part_voice member) { notes[member.slot] = &note; });
      }
    }
  }

  void each(auto visit) const noexcept {
    for (unsigned slot = 0; slot < size; ++slot) {
      if (const auto* note = notes[slot]) {
        visit(part_voice{*note, slot});
      }
    }
  }
};

// a source copy bypasses the inserts. carry its phase through a
// graph edit only for the notes that can still reach this part.
void transfer_copies(path& to, const path* from, const playing_members& active) noexcept {
  std::span<const source_send> copies;
  if (from) {
    copies = from->copies;
  }
  for (auto& send : to.copies) {
    const auto id = send.controls.spec().id;
    const auto previous =
        std::ranges::find(copies, id, [](const auto& item) { return item.controls.spec().id; });
    if (previous != copies.end()) {
      carry_slots(send.levels, previous->levels);
    } else {
      std::ranges::fill(send.levels, 0.);
    }
    if (send.before_amp.empty() && send.after_amp.empty()) {
      continue;
    }

    active.each([&](part_voice member) {
      const auto slot = member.slot;
      if (previous == copies.end() || !from->owns(member)) {
        send.reset(slot);
        return;
      }
      send.before_amp.inherit(slot, previous->before_amp);
      send.after_amp.inherit(slot, previous->after_amp);
      if (to.timing[slot].stereo && !from->timing[slot].stereo) {
        send.widen(slot);
      }
    });
  }
}

// state is indexed for playback. resolve identities once when the graph changes.
struct controller_order {
  std::array<unsigned, limits::modulators> old{};
  unsigned count{};

  controller_order(const patch& before, const patch& after) noexcept {
    for (const auto& mod : after.modulators) {
      unsigned slot = limits::modulators;
      for (unsigned j = 0; j < before.modulators.size(); ++j) {
        if (before.modulators[j].id == mod.id && before.modulators[j].kind() == mod.kind() &&
            before.modulators[j].trigger_from == mod.trigger_from) {
          slot = j;
          break;
        }
      }
      old[count++] = slot;
    }
  }

  template <typename T> void apply(std::array<T, limits::modulators>& history) const noexcept {
    const auto prior = history;
    for (unsigned i = 0; i < count; ++i) {
      const auto j = old[i];
      history[i] = j == limits::modulators ? T{} : prior[j];
    }
  }

  void apply(modulation_frame& frame) const noexcept {
    apply(frame.history);
    const auto values = frame.values;
    const auto held = frame.held;
    frame.held.reset();
    for (unsigned i = 0; i < count; ++i) {
      const unsigned j = old[i];
      frame.custom(i) = j == limits::modulators ? 0. : values[input_count + j];
      if (j != limits::modulators) {
        frame.held[i] = held[j];
      }
    }
  }

  void apply(voice& note) const noexcept {
    apply(note.controls);
    apply(note.restarted);
    const auto captured = note.captured;
    const auto locks = note.locks;
    const auto cycles = note.cycles;
    note.captured.reset();
    for (unsigned i = 0; i < count; ++i) {
      const auto j = old[i];
      if (j != limits::modulators) {
        note.cycles[i] = cycles[j];
        note.captured[i] = captured[j];
        note.locks[i] = locks[j];
      }
    }
  }
};

struct group_order {
  std::array<unsigned, std::max(limits::bus, limits::chain)> outputs{};

  group_order(const input_layout& before, const input_layout& after) noexcept {
    // follow groups by identity even when reordered during a switch.
    for (unsigned i = 0; i < before.lanes.size(); ++i) {
      outputs[i + 1] = after.slot(before.lanes[i]);
    }
  }

  void follow(
      source_route& to, const source_route& from, unsigned count, frame now, double rate
  ) const noexcept {
    to.from.fill(0);
    // a reorder or an unrelated edit must not restart a fade mid-note.
    const bool continuing = outputs[from.target] == to.target;
    const auto position = continuing ? 0 : from.progress(now, rate);
    for (unsigned i = 0; i < std::max(1u, count); ++i) {
      to.from[outputs[i]] += from.weight(i, position);
    }
    to.start = continuing ? from.start : now;
  }

  void apply(path& to, const path& from) const noexcept {
    carry_slots(to.timing, from.timing);
    to.amp.inherit_duration(from.amp);
    for (auto& state : to.movements) {
      const auto prior = std::ranges::find(from.movements, state.id, &part_memory::id);
      if (prior != from.movements.end()) {
        carry_slots(state.history, prior->history);
      } else {
        std::ranges::fill(state.history, motion_memory{});
      }
    }
    for (auto& slot : to.timing) {
      if (slot.attack != onset::started) {
        continue;
      }
      if (!to.outputs) {
        slot.levels = {1.};
        continue;
      }
      const auto before = slot.levels;
      slot.levels.fill(0.);
      slot.levels[0] = before[0];
      for (unsigned i = 1; i < from.outputs; ++i) {
        // a removed main group falls back to direct. a removed send
        // has no remaining return and must never leak into the dry path.
        if (outputs[i] || i == from.destination) {
          slot.levels[outputs[i]] += before[i];
        }
      }
    }
  }
};

} // namespace

void instrument::separate_rule(
    node_id from, const repeat_rule* kept, const repeat_rule& copy, unsigned capacity
) noexcept {
  const auto to = copy.settings.id;
  // undo and redo can both arrive before a single sample. don't let
  // a retired copy claim a slot when its id is used again.
  for (unsigned i = notes.size(); i > 0; --i) {
    const auto& note = notes[i - 1];
    if (note.playing.rule == to) {
      if (latest == &note) {
        latest = nullptr;
      }
      notes.retire(i - 1);
    }
  }
  for (unsigned i = notes.size(); i > 0; --i) {
    auto& key = notes[i - 1].playing;
    const auto input = key.trigger.input();
    if (key.rule != from || !copy.accepts(input)) {
      continue;
    }
    if (kept && kept->accepts(input)) {
      notes.share_attack(i - 1, to, capacity);
    } else {
      key.rule = to;
    }
  }
}

void instrument::transfer_rules(program& next, std::span<const phase_copy> phases) noexcept {
  const auto rule_id = [](const repeat_rule& rule) { return rule.settings.id; };
  if (next.repeats.size() != loaded->repeats.size()) {
    control_end = now;
  }
  for (auto& old : loaded->repeats) {
    // the previous program can return from an audition after key-up.
    // only the live player keeps the position of the held chord.
    const auto cycle = std::exchange(old.cycle, {});
    const auto id = old.settings.id;
    const auto found = std::ranges::find(next.repeats, id, rule_id);
    // keep the existing gate and open recording pass on the rule that
    // actually generated them. only the sound and clock need to continue.
    for (const auto& [to, from] : phases) {
      if (from != id || loaded->find(to)) {
        continue;
      }
      const auto copy = std::ranges::find(next.repeats, to, rule_id);
      if (copy == next.repeats.end() || !copy->settings.base.on() ||
          copy->settings.base.clock() != old.settings.base.clock()) {
        continue;
      }
      if (copy->follows(notes.inputs())) {
        copy->cycle = cycle;
      }
      if (old.plays_notes() && copy->plays_notes()) {
        const auto* kept = found == next.repeats.end() ? nullptr : &*found;
        separate_rule(id, kept, *copy, unsigned(next.sound.output.base.voices()));
      }
    }
    if (found == next.repeats.end()) {
      release_rule(id);
      end_cycle(old);
      control_end = now;
      continue;
    }

    auto& rule = *found;
    const auto& before = old.settings.base;
    const auto& after = rule.settings.base;
    const bool same_clock = before.clock() == after.clock();
    const bool same_input = before.channel() == after.channel() &&
                            old.uses_midi() == rule.uses_midi() && before.on() == after.on();
    bool same_targets = old.targets().size() == rule.targets().size();
    if (!same_input || (!same_clock && old.plays_notes())) {
      release_rule(id);
      control_end = now;
    } else {
      for (const auto& target : old.targets()) {
        if (std::ranges::find(rule.targets(), target) == rule.targets().end()) {
          same_targets = false;
          if (target.enabled) {
            release_rule(id, target.input);
          }
          control_end = now;
        }
      }
    }

    if (same_clock && rule.follows(notes.inputs())) {
      rule.cycle = cycle;
      if (same_input && same_targets && before.length() == after.length()) {
        rule.pass_open = std::exchange(old.pass_open, false);
      }
    } else {
      control_end = now;
    }
    end_cycle(old);
  }
}

void instrument::transfer(program& next, std::span<const phase_copy> phases) noexcept {
  const auto origin_of = [&](node_id id) {
    const auto clone = std::ranges::find(phases, id, &phase_copy::to);
    return clone == phases.end() ? id : clone->from;
  };
  auto previous =
      [this](node_id id, std::optional<voice_origin> origin = {}) -> program::entry* {
    const auto it = loaded->index.find(id);
    if (it == loaded->index.end()) {
      return nullptr;
    }
    const auto* prior = it->second.owner;
    // equal slot numbers only have meaning on paths hearing the same input.
    if (bool(prior) != bool(origin) || (prior && prior->origin() != *origin)) {
      return nullptr;
    }
    return &it->second;
  };

  transfer_rules(next, phases);
  notes.retain_sequences(next.sound.parts);

  control_values current;
  const auto chord = shared();
  for (auto& effect : next.bus) {
    auto* old = previous(effect.controls.spec().id);
    auto* prior = old ? old->processor : nullptr;
    for (unsigned c = 0; c < effect.processor.size(); ++c) {
      transfer_insert(effect, prior, c, [&](insert& from) {
        return from.controls.read(current, chord);
      });
    }
  }

  if (mix.listening().outlet >= source_taps::member) {
    carry_slots(next.auditions, loaded->auditions);
  }
  const group_order groups(loaded->inputs, next.inputs);
  if (next.inputs.count() && loaded->inputs.lanes != next.inputs.lanes) {
    mix.move_inputs(std::span(groups.outputs).first(loaded->inputs.count()));
  }
  for (auto& path : next.paths) {
    const auto origin = path.origin();
    auto before = origin;
    if (!phases.empty() && before.rule && !loaded->find(before.rule)) {
      before.rule = origin_of(before.rule);
    }
    const auto* amp = previous(path.data.amp.id, before);
    if (amp && amp->module->kind() == module_kind::amp) {
      groups.apply(path, *amp->owner);
    } else {
      std::ranges::fill(path.timing, part_timing{});
    }

    const auto* prior = amp ? amp->owner : nullptr;
    const input_layout empty;
    const group_order inputs(prior ? prior->inputs : empty, path.inputs);

    const playing_members active(path, notes);
    active.each([&](part_voice member) {
      // two strokes may have different counts in the same prepared bank.
      if (!prior || !prior->owns(member)) {
        path.timing[member.slot] = {};
        for (auto& state : path.movements) {
          state.history[member.slot] = {};
        }
      } else if (prior->stack(member.note.scope) != path.stack(member.note.scope)) {
        // All members take their new share of the stereo sum on the same sample.
        path.timing[member.slot].mix = {};
      }
    });
    for (auto& source : path.sources) {
      const auto& spec = source.controls.spec();
      const auto parent = origin_of(spec.id);
      const bool twin = parent != spec.id;
      auto* old = previous(parent, before);
      const auto* from = old && old->module->kind() == spec.kind() ? old->generator : nullptr;
      source.output.start = source.band.start = indefinite;
      if (path.inputs.count() && prior && old && old->owner == prior && old->generator) {
        inputs.follow(source.output, old->generator->output, prior->inputs.count(), now, rate);
        if (source.can_split) {
          const auto& band =
              old->generator->can_split ? old->generator->band : old->generator->output;
          inputs.follow(source.band, band, prior->inputs.count(), now, rate);
        }
      }

      const auto kind = spec.kind();
      const bool reconnected =
          from && kind == module_kind::take &&
          trigger_origin(path, source) != trigger_origin(*old->owner, *from);
      const auto& listen = mix.listening();
      if (listen.outlet && listen.probe == spec.id && (reconnected || !from)) {
        mix.listen(nullptr, 0, true);
      }

      // free and paused clocks both survive an edit during a rest. a graph
      // returning from audition must discard any unmatched phase.
      for (unsigned slot = 0; slot < active.size; ++slot) {
        const auto* note = active.notes[slot];
        const bool carry = from && (note ? old->owner->owns({*note, slot})
                                         : slot < old->owner->timing.size() &&
                                               from->voices.has_phase(slot, kind));
        if (!carry) {
          if (source.voices.has_phase(slot, kind)) {
            source.voices.reset(slot);
          }
          if (note) {
            source.start({*note, slot});
          }
        } else if (twin) {
          source.voices.split(slot, from->voices, kind);
        } else {
          source.voices.inherit(slot, from->voices);
          if (reconnected) {
            source.voices.sample(slot).detach_contacts();
          }
        }
      }
    }

    // a processor moved from a wider part can have a tail in each channel.
    // decide the layout before inheriting any of this part's processors.
    for (const auto& effect : path.mix_inserts()) {
      const auto* old = previous(effect.controls.spec().id, before);
      if (!old || !old->processor || old->owner == (amp ? amp->owner : nullptr)) {
        continue;
      }
      active.each([&](part_voice member) {
        if (old->owner->owns(member)) {
          path.timing[member.slot].stereo |=
              old->owner->stereo_at(*old->processor, member.slot);
        }
      });
    }

    transfer_copies(path, prior, active);
    for (auto& effect : path.inserts) {
      const auto id = effect.controls.spec().id;
      const auto parent = origin_of(id);
      auto* old = previous(parent, before);
      auto* prior = old ? old->processor : nullptr;

      active.each([&](part_voice member) {
        const auto& [note, slot] = member;
        const auto settings = [&](insert& from) {
          control_values amplitude;
          const auto trigger = old->owner->trigger(amplitude, member);
          return from.controls.read(current, note.scope, note.controls, &trigger.local);
        };
        const bool present =
            prior && old->owner->owns(member) && old->owner->can_resume(*prior, slot);
        const bool inherited =
            transfer_insert(effect, present ? prior : nullptr, slot, settings, parent != id);
        if (inherited && path.stereo_at(effect, slot) && !old->owner->stereo_at(*prior, slot)) {
          effect.widen(slot);
        }
        // moving a ringing insert can give an untouched part an audible tail.
        if (inherited && old->owner->timing[slot].attack == onset::started) {
          path.timing[slot].attack = onset::started;
        }
      });
    }
  }

  const controller_order order(loaded->sound, next.sound);
  order.apply(controllers.shared);
  order.apply(controllers.running);
  controllers.triggers = {};
  if (have_tail) {
    order.apply(tail);
  }
  for (unsigned i = 0; i < notes.size(); ++i) {
    auto& note = notes[i];
    // group numbers belong to one graph. held tails follow the pad through a live edit.
    note.drum = next.find_pad(note.playing.trigger.pad);
    order.apply(note);
    note.active.reset();
  }
}

void instrument::reconcile_ties() noexcept {
  // A removed, shortened or repitched key cannot wait for its old note-off.
  for (const auto& key : notes.inputs()) {
    if (key.from_pattern() && key.gate == indefinite) {
      const auto* e = loaded->find_step(key.trigger.id);
      if (!e || !e->tied(loaded->sequence.grid.steps) ||
          e->settings.base.key() != key.trigger.key) {
        notes.release(key.trigger.id, now, true);
        control_end = now;
      }
    }
  }
}

void instrument::reschedule() noexcept {
  reconcile_ties();
  clock.rebuild(loaded->sequence, rate, project.tempo_at(now, 0));
  // preserve the modulation grid. only a newly scheduled onset or loop
  // boundary may shorten the current interval.
  if (clock.running && now < control_end) {
    control_end = now + clock.available(unsigned(control_end - now));
  }
}

bool instrument::exchange_phrase(phrase& next) noexcept {
  if (!loaded || !loaded->valid_phrase(next)) {
    return false;
  }
  std::swap(loaded->sequence.grid, next);
  reschedule();
  return true;
}

std::unique_ptr<program> instrument::install(
    std::unique_ptr<program> next, bool restart, std::span<const phase_copy> phases
) noexcept {
  if (!next) {
    return {};
  }

  compare_power(0);
  if (restart || !loaded) {
    // a new patch starts at zero. keep an audition running across
    // browsing, while an explicit host reset still stops it.
    const bool running = clock.running;
    reset();
    for (auto& layer : next->paths) {
      layer.reset();
    }
    mix.solo(0, next->bus);
    mix.listen(nullptr, 0, true);
    loop(running);
  } else {
    if (loaded->sound.output.base.mode() != next->sound.output.base.mode()) {
      notes.change_mode(next->sound.output.base, now, rate);
    }
    transfer(*next, phases);

    const auto& listen = mix.listening();
    if (!next->find(listen.probe)) {
      mix.listen(nullptr, 0, true);
    }
    if (!next->find(listen.solo)) {
      mix.solo(0, next->bus);
    }
  }

  auto previous = std::exchange(loaded, std::move(next));
  loaded->reset_listeners(restart ? nullptr : previous.get());
  reschedule();
  if (!restart && previous && !previous->repeats.empty()) {
    resume_direct(previous.get());
  }
  return previous;
}

} // namespace knf::player
