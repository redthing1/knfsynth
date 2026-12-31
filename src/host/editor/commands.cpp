#include "host/editor/commands.hpp"

#include <algorithm>

namespace knf::host::editor {
static_assert(std::atomic<unsigned>::is_always_lock_free);

bool commands::send(session& project, action command) noexcept {
  const auto slot = written.load(std::memory_order_relaxed);
  const auto consumed = read.load(std::memory_order_acquire);
  // an exchanged shape comes back in its original slot. reclaim it on
  // the producer side, after the player has stopped borrowing it.
  while (retired != consumed) {
    items[retired++ % capacity].command = signal::finish;
  }
  const auto pending = slot - consumed;
  if (pending == capacity) {
    return false;
  }

  // reserve the final slot so recovery follows the presses and gestures
  // it releases, even when their revision must wait for the next block.
  const bool overflow = pending == capacity - 1;
  if (overflow) {
    command = signal::close;
  } else if (auto* change = std::get_if<control>(&command)) {
    change->published = project.publish(change->edit);
  } else if (
      auto* curve = std::get_if<shape>(&command);
      curve && std::holds_alternative<drawing_ptr<wavetable>>(curve->data)
  ) {
    // only an accepted live edit advances the table used by later gestures.
    if (auto* old = project.last_table(curve->target, curve->local)) {
      *old = curve->data;
    }
  }

  items[slot % capacity] = {project.current().identity(), std::move(command)};
  written.store(slot + 1, std::memory_order_release);
  return !overflow;
}

void commands::lift(performance& output) noexcept {
  while (count) {
    output.player().note_off(down[--count]);
  }
}

void commands::finish(gesture_sink& sink) noexcept {
  while (held) {
    sink.end(touched[--held]);
  }
}

void commands::apply(
    action& command, performance& output, gesture_sink& sink, bool current
) noexcept {
  if (auto* change = std::get_if<control>(&command)) {
    const auto& edit = change->edit;
    if (!change->published) {
      if (current && output.playing()) {
        output.player().set(edit);
      }
      return;
    }

    // a followed lane keeps its gesture even when its graph has changed.
    const auto* lane = output.apply_binding(change->published);
    if (!lane) {
      return;
    }
    const auto id = lane->id;
    const auto end = touched.begin() + held;
    if (std::find(touched.begin(), end, id) == end) {
      if (held == touched.size()) {
        finish(sink);
      }
      touched[held++] = id;
      sink.begin(id);
    }
    sink.value(id, lane->to_host(*edit.value));
    return;
  }
  auto* event = std::get_if<signal>(&command);
  if (event && (*event == signal::finish || *event == signal::close)) {
    finish(sink);
  }
  if (!output.playing() || (event && *event == signal::finish)) {
    return;
  }

  auto& synth = output.player();
  if (auto* trial = std::get_if<audition>(&command)) {
    output.audition(trial->graph, trial->scope);
  } else if (auto* edits = std::get_if<audition_edits>(&command)) {
    if (!current) {
      return;
    }
    if (edits->restore) {
      if (!output.compare_settings(*edits->restore)) {
        return;
      }
    } else if (!output.can_adjust_audition()) {
      return;
    }
    for (auto& edit : edits->values) {
      if (auto* value = std::get_if<player::edit>(&edit)) {
        synth.set(*value);
      } else {
        std::get<shape>(edit).apply(synth);
      }
    }
  } else if (auto* curve = std::get_if<shape>(&command)) {
    curve->apply(synth);
  } else if (auto* step = std::get_if<holds>(&command)) {
    synth.exchange_holds(step->target, step->values);
  } else if (auto* grid = std::get_if<std::unique_ptr<phrase>>(&command)) {
    synth.exchange_phrase(**grid);
  } else if (auto* start = std::get_if<press>(&command)) {
    const auto& key = start->key;
    if (count == down.size()) {
      lift(output);
    }
    const auto end = down.begin() + count;
    if (std::find(down.begin(), end, key.id) == end) {
      down[count++] = key.id;
    }
    synth.note_on(key, start->when_idle, start->repeat_step);
  } else if (auto* key = std::get_if<release>(&command)) {
    const auto end = down.begin() + count;
    const auto found = std::find(down.begin(), end, key->handle);
    if (found != end) {
      *found = down[--count];
      synth.note_off(key->handle, key->cut);
    }
  } else if (auto* finger = std::get_if<key_expression>(&command)) {
    const auto end = down.begin() + count;
    if (std::find(down.begin(), end, finger->handle) == end) {
      return;
    }
    if (finger->type == key_expression::tuning) {
      synth.key_tuning(finger->handle, finger->value.value_or(0));
    } else {
      synth.key_pressure(finger->handle, finger->value);
    }
  } else if (auto* loop = std::get_if<preview>(&command)) {
    synth.loop(loop->play);
  } else if (auto* probe = std::get_if<listen>(&command)) {
    if (std::holds_alternative<std::monostate>(probe->cycle)) {
      synth.listen(probe->id, probe->outlet, probe->frequency, probe->strike);
    } else {
      synth.listen_cycle(probe->id, probe->cycle, probe->strike);
    }
  } else if (auto* part = std::get_if<solo>(&command)) {
    synth.solo(part->id);
  } else if (auto* power = std::get_if<compare_power>(&command)) {
    synth.compare_power(power->id, power->scope);
  } else if (auto* hold = std::get_if<freeze>(&command)) {
    synth.freeze(hold->id, hold->down);
  } else if (auto* amount = std::get_if<expression>(&command)) {
    if (amount->type == expression::bend) {
      synth.pitch_bend(amount->value);
    } else if (amount->type == expression::wheel) {
      synth.mod_wheel(amount->value);
    } else {
      synth.aftertouch(amount->value);
    }
  } else if (event) {
    if (*event == signal::end_audition) {
      output.end_audition();
      return;
    }
    lift(output);
    if (*event == signal::close) {
      output.end_audition();
      output.restore_expression();
      synth.listen(0);
      synth.compare_power(0);
      synth.freeze(0, false);
      synth.solo(0);
      synth.loop(false);
    }
    if (*event == signal::panic) {
      output.keys.reset();
      synth.panic();
    }
  }
}

void commands::consume(performance& output, gesture_sink& sink) noexcept {
  const auto stamp = output.identity();
  if (stamp.preset != preset) {
    finish(sink);
    count = 0;
    preset = stamp.preset;
  }
  auto cursor = read.load(std::memory_order_relaxed);
  const auto limit = written.load(std::memory_order_acquire);
  while (cursor != limit) {
    auto& item = items[cursor % capacity];
    // a newer document may have arrived since the host began this block.
    if (item.stamp.revision > stamp.revision) {
      break;
    }
    ++cursor;
    if (item.stamp.preset != stamp.preset) {
      continue;
    }
    const bool current = item.stamp.revision == stamp.revision;
    if (!current && (std::holds_alternative<audition>(item.command) ||
                     std::holds_alternative<shape>(item.command) ||
                     std::holds_alternative<std::unique_ptr<phrase>>(item.command) ||
                     std::holds_alternative<holds>(item.command))) {
      continue;
    }
    apply(item.command, output, sink, current);
  }
  read.store(cursor, std::memory_order_release);
}
} // namespace knf::host::editor
