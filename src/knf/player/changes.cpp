#include "knf/player/instrument.hpp"

#include <utility>

namespace knf::player {
namespace {

void move_processor(insert& to, insert& from, unsigned channel, auto read_previous) noexcept {
  const auto old = from.controls.spec().kind;
  const auto next = to.controls.spec().kind;
  if (old == next) {
    to.memory[channel] = from.memory[channel];
    if (!to.changes.empty()) {
      to.changes[channel] = from.changes[channel];
    }
  } else if (is_filter(old) && is_filter(next)) {
    const auto model = read_previous(from);
    to.changes[channel] = {from.memory[channel].filter, model.values, old, 0};
  }
}

void start_source(
    dsp::source_state& to, const dsp::source_state* from, module_kind kind, bool twin
) noexcept {
  if (!from) {
    to.reset(kind);
    return;
  }
  if (!twin) {
    to = *from;
    return;
  }

  // split sources inherit timing, then acquire their own controls and gain ramp.
  to.reset(kind);
  to.oscillator = from->oscillator;
  if (kind == module_kind::bank) {
    std::get<dsp::partial_source>(to.state) = std::get<dsp::partial_source>(from->state);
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
        if (before.modulators[j].id == mod.id && before.modulators[j].kind == mod.kind) {
          slot = j;
          break;
        }
      }
      old[count++] = slot;
    }
  }

  void apply(modulation_frame& frame) const noexcept {
    const auto values = frame.values;
    for (unsigned i = 0; i < count; ++i) {
      frame.custom(i) = old[i] == limits::modulators ? 0. : values[input_count + old[i]];
    }
  }

  void apply(voice& note) const noexcept {
    apply(note.controls);
    const auto captured = note.captured;
    const auto locks = note.locks;
    const auto cycles = note.cycles;
    note.captured.reset();
    for (unsigned i = 0; i < count; ++i) {
      const auto j = old[i];
      if (j != limits::modulators) {
        note.cycles[i] = cycles[j];
        if (captured[j]) {
          note.captured[i] = true;
          note.locks[i] = locks[j];
        }
      }
    }
  }
};

} // namespace

void instrument::transfer(program& next, std::span<const phase_copy> phases) noexcept {
  auto previous = [this](node_id id, node_id pad = 0) -> program::entry* {
    const auto it = loaded->index.find(id);
    if (it == loaded->index.end() || it->second.pad != pad) {
      return nullptr;
    }
    return &it->second;
  };

  for (const auto& old : loaded->repeats) {
    if (!next.find(old.settings.id)) {
      release_rule(old.settings.id);
    }
  }
  for (auto& rule : next.repeats) {
    const auto& spec = rule.settings;
    const auto found =
        std::find_if(loaded->repeats.begin(), loaded->repeats.end(), [&](const auto& old) {
          return old.settings.id == spec.id;
        });
    if (found != loaded->repeats.end() &&
        (spec.base.channel != found->settings.base.channel ||
         rule.uses_midi() != found->uses_midi() || spec.base.on != found->settings.base.on)) {
      release_rule(spec.id);
      control_end = now;
    }
    if (found != loaded->repeats.end() && spec.base.clock == found->settings.base.clock &&
        rule.follows(notes.inputs())) {
      rule.cycle = found->cycle;
    } else {
      control_end = now;
    }
  }

  const auto chord = shared();
  for (auto& effect : next.bus) {
    auto* old = previous(effect.controls.spec().id);
    if (old && old->processor && old->processor->memory.size() == effect.memory.size()) {
      for (unsigned c = 0; c < effect.memory.size(); ++c) {
        move_processor(effect, *old->processor, c, [&](insert& from) {
          return from.controls.read(chord);
        });
      }
    }
  }

  for (auto& path : next.paths) {
    const auto pad = path.data.pad;
    for (auto& source : path.sources) {
      const auto& spec = source.controls.spec();
      const auto clone = std::find_if(phases.begin(), phases.end(), [&](const auto& item) {
        return item.to == spec.id;
      });
      const bool twin = clone != phases.end();
      auto* old = previous(twin ? clone->from : spec.id, pad);
      auto* src = old && old->module->kind == spec.kind ? old->generator : nullptr;

      for (unsigned i = 0; i < notes.size(); ++i) {
        const auto& note = notes[i];
        if (note.playing.trigger.pad == pad) {
          const unsigned slot = note.slot;
          const auto* from = src ? &src->voices[slot] : nullptr;
          start_source(source.voices[slot], from, spec.kind, twin);
        }
      }
    }

    for (auto& effect : path.inserts) {
      auto* old = previous(effect.controls.spec().id, pad);
      if (!old || !old->processor || old->processor->memory.size() != effect.memory.size()) {
        continue;
      }

      for (unsigned i = 0; i < notes.size(); ++i) {
        const auto& note = notes[i];
        if (note.playing.trigger.pad == pad) {
          move_processor(effect, *old->processor, note.slot, [&](insert& from) {
            const auto trigger = from.amp->trigger(note.scope, note.controls);
            return from.controls.read(note.scope, &note.controls, &trigger.local);
          });
        }
      }
    }
  }

  const controller_order order(loaded->sound, next.sound);
  if (have_tail) {
    order.apply(tail);
  }
  for (unsigned i = 0; i < notes.size(); ++i) {
    auto& note = notes[i];
    order.apply(note);
    note.active.reset();
  }
}

void instrument::reschedule() noexcept {
  for (unsigned i = 0; i < notes.size(); ++i) {
    // a legato key can change after the attack. follow the step that
    // actually struck this voice while the previous grid is still alive.
    auto& event = notes[i].event;
    if (event) {
      event = loaded->find_step(event->settings.id);
    }
  }

  clock.rebuild(loaded->sequence, rate);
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

  if (restart || !loaded) {
    // a new patch starts at zero. keep an audition running across
    // browsing, while an explicit host reset still stops it.
    const bool running = clock.running;
    reset();
    mix.solo(0, next->bus);
    mix.listen(0, false, true);
    loop(running);
  } else {
    if (loaded->sound.output.base.mode != next->sound.output.base.mode) {
      control_end = now;
      notes.release_lead(now);
    }
    transfer(*next, phases);

    const auto& listen = mix.listening();
    if (!next->find(listen.probe)) {
      mix.listen(0, false, true);
    }
    if (!next->find(listen.solo)) {
      mix.solo(0, next->bus);
    }
  }

  auto previous = std::exchange(loaded, std::move(next));
  reschedule();
  if (!restart && previous && !previous->repeats.empty()) {
    resume_direct(previous.get());
  }
  return previous;
}

} // namespace knf::player
