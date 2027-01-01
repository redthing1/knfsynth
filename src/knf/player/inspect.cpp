#include "knf/dsp/effects/drive.hpp"
#include "knf/dsp/effects/filter.hpp"
#include "knf/dsp/effects/resonator.hpp"
#include "knf/dsp/effects/snare.hpp"
#include "knf/dsp/signal.hpp"
#include "knf/player/instrument.hpp"

#include <cmath>
#include <utility>

namespace knf::player {
namespace {

void measure_lfo(
    meter_sink& sink,
    const module_spec& mod,
    unsigned slot,
    const voice& current,
    std::span<const voice*> held
) noexcept {
  // random paths need the full turn number. the first position always
  // belongs to the note whose controls the editor is following.
  const auto type = lfo_shape(mod.base.type());
  const bool sequence = type == lfo_shape::random || type == lfo_shape::drift;
  const auto turn = [&](const voice& v) {
    const auto phase = v.cycles[slot];
    return sequence ? phase : signal::fraction(phase);
  };

  std::array<double, limits::voices> positions;
  unsigned used = 0;
  positions[used++] = turn(current);
  for (const auto* v : held) {
    if (v != &current) {
      positions[used++] = turn(*v);
    }
  }
  if (used == 1) {
    sink.cursor(mod.id, positions[0]);
  } else {
    sink.phases(mod.id, std::span(positions).first(used));
  }
}

void measure(meter_sink& sink, insert& node, unsigned slot, bool shared = false) noexcept {
  const auto& spec = node.controls.spec();
  if (has_feedback_path(spec.kind())) {
    if (const auto held = node.processor.held_loop(slot, spec.kind())) {
      sink.frozen(spec.id, *held);
    }
  }
  if (spec.kind() == module_kind::chorus) {
    sink.cursor(spec.id, node.processor.chorus_phase(slot));
    return;
  }
  if (spec.kind() == module_kind::body) {
    sink.ringing(spec.id, node.processor.ringing(slot));
    return;
  }

  // drain both stereo histories. a solo switch should never bring back
  // peaks collected while that mix was inaudible.
  const auto read = [&](auto take) {
    auto& processor = node.processor;
    if (shared) {
      for (unsigned i = 0; i < processor.size(); ++i) {
        if (i != slot) {
          (processor.*take)(i);
        }
      }
    }
    return (processor.*take)(slot);
  };

  if (spec.kind() == module_kind::lane) {
    const auto peaks = read(&dsp::effect::take_return);
    if (peaks.input > 0) {
      sink.levels(spec.id, peaks.input, peaks.output);
    }
  } else if (spec.kind() == module_kind::snare) {
    const auto peaks = read(&dsp::effect::take_snare);
    if (peaks.head > 0 || peaks.wires > 0) {
      sink.levels(spec.id, peaks.head, peaks.wires);
      sink.outlets(spec.id, peaks.contact);
    }
  } else if (spec.kind() == module_kind::drive) {
    const auto range = read(&dsp::effect::take_drive);
    sink.balance(spec.id, range.levels.dry, range.levels.wet);
    if (range.low < 0 || range.high > 0) {
      sink.excursion(spec.id, range.low, range.high);
    }
  } else if (spec.kind() == module_kind::compressor) {
    sink.compression(spec.id, read(&dsp::effect::take_compression));
  } else if (spec.kind() == module_kind::lift) {
    sink.lift(spec.id, read(&dsp::effect::take_lift));
  } else if (spec.kind() == module_kind::echo) {
    sink.outlets(spec.id, read(&dsp::effect::take_taps).peaks);
  } else if (spec.kind() == module_kind::trails) {
    sink.outlets(spec.id, read(&dsp::effect::take_trails).peaks);
  } else if (spec.kind() == module_kind::imprint) {
    sink.imprint(spec.id, node.processor.tone(slot));
  } else if (
      is_filter(spec.kind()) || spec.kind() == module_kind::comb ||
      spec.kind() == module_kind::mesh
  ) {
    const auto [peaks, levels] = read(&dsp::effect::take_filter);
    sink.balance(spec.id, levels.dry, levels.wet);
    sink.filter(spec.id, peaks);
  }
}

void report(meter_sink& sink, const target& control, const control_values& values) noexcept {
  control.visit(values, [&](node_id id, unsigned port, double value) {
    sink.resolved(id, port, value);
  });
}

void show_layer(
    meter_sink& sink,
    path& layer,
    part_voice member,
    frame now,
    double rate,
    double pitch,
    bool newest
) noexcept {
  control_values amplitude, current;
  const auto& note = member.note;
  const auto triggered = layer.trigger(amplitude, member, nullptr, &sink);
  const auto& [amp, gate, local] = triggered;
  const auto origin = amp.gate() ? note.playing.gate : note.start;
  const double age = 1000. * (now - origin) / rate;
  const bool held = !amp.gate() && !amp.length() && note.playing.gate > now;
  const auto& trigger = note.playing.trigger;
  // A movement can bend the members in opposite directions. Only the
  // inspected voice should publish control and modulation readings.
  const auto count = layer.stack(note.scope);
  std::array<stack_meter, limits::part_stack> stack;
  if (count > 1) {
    const double pan = note.drum ? note.drum->settings.base.pan() : 0;
    const auto read = [pan](const part_trigger& state) -> stack_meter {
      return {state.pitch(0), state.pan(pan)};
    };
    layer.each_member(note, [&](part_voice other) {
      stack[other.index()] =
          other.slot == member.slot ? read(triggered) : read(layer.trigger(current, other));
    });
  }
  sink.active(
      layer.data.settings.id,
      {age,
       held ? -1 : gate,
       triggered.pitch(pitch),
       local.beats.elapsed,
       trigger.key,
       trigger.velocity,
       newest,
       std::span(stack).first(count > 1 ? count : 0),
       member.index()}
  );

  // use the part's own onset and gate for both the sound and the display.
  constexpr unsigned duration =
      port(module_kind::amp, "duration") - ports(module_kind::amp).data();
  bool sent_duration = false;
  layer.amp.visit(amp, [&](node_id id, unsigned index, double value) {
    sink.resolved(id, index, value);
    if (index == duration) {
      sent_duration = true;
    }
  });
  if (!sent_duration && amp.duration() != layer.data.amp.values(note.scope).duration()) {
    sink.resolved(layer.data.amp.id, duration, amp.duration());
  }
  const auto describe = [&](const target& control) -> const control_values& {
    const auto& values = control.read(current, note.scope, note.controls, &local, &sink).values;
    report(sink, control, values);
    return values;
  };
  for (const auto& copy : layer.copies) {
    describe(copy.controls);
  }
  for (const auto& send : layer.sends) {
    describe(send.controls);
  }
  for (auto& effect : layer.inserts) {
    describe(effect.controls);
    measure(sink, effect, member.slot);
  }

  std::array<dsp::oscillator_clock, limits::chain> clocks{};
  for (unsigned i = 0; i < layer.sources.size(); ++i) {
    auto& source = layer.sources[i];
    for (const auto& output : source.outputs) {
      if (output.to) {
        describe(output.controls);
      }
    }
    const auto& values = describe(source.controls);
    const auto& m = source.controls.spec();
    if (!m.values(note.scope).on()) {
      continue;
    }
    const auto launch = source.voices.launch(member.slot, m.kind());
    if (!launch.empty()) {
      sink.launch(m.id, launch);
      if (!layer.tuning.empty()) {
        clocks[i] = source.voices.clock(member.slot, m.kind());
        clocks[i].phase += values.phase() * .01;
      }
    }
    if (m.kind() == module_kind::table) {
      const auto head = source.voices.head(member.slot);
      if (head.x >= 0) {
        sink.table(m.id, head, m.values(note.scope).clock() != 3);
      }
    }
    const auto cursor = source.voices.cursor(member.slot);
    if (cursor >= 0) {
      sink.cursor(m.id, cursor);
      if (m.kind() == module_kind::take) {
        if (auto* player = source.voices.sample(member.slot).active_grains()) {
          // A short grain may already have ended since the last screen update.
          if (player->count || player->struck) {
            sink.grains(
                m.id,
                std::span(player->grains).first(player->count),
                std::exchange(player->struck, 0u)
            );
          }
          if (player->gate == 1 || player->gate == catalog::hit_launch) {
            const auto meter = std::exchange(player->peaks, {});
            sink.levels(m.id, meter.peak, meter.fired ? 1 : 0);
          }
        }
      }
      if (m.kind() == module_kind::bank &&
          !drawing_as<partial_bank>(m.shape(note.scope)).rings.empty()) {
        const auto [age_ms, selected] = source.voices.ring_times(member.slot);
        sink.decay(m.id, age_ms, selected);
      }
    }
  }

  // compare the actual centre clocks. recomputing phase from age and
  // pitch would jump after every tuning edit, glide or phase restart.
  for (const auto& [from, to] : layer.tuning) {
    const auto& a = clocks[from];
    const auto& b = clocks[to];
    if (a.step && b.step) {
      const auto id = layer.sources[to].controls.spec().id;
      sink.tuning(id, signal::fraction(b.phase - a.phase), (b.step - a.step) * rate);
    }
  }
}
} // namespace

snapshot instrument::inspect(node_id pad) const noexcept {
  const voice* current = nullptr;
  for (unsigned i = notes.size(); i > 0; --i) {
    const auto& candidate = notes[i - 1];
    if (!pad || candidate.playing.trigger.pad == pad) {
      current = &candidate;
      break;
    }
  }

  return {
      current,
      now,
      clock.position / rate,
      current ? current_pitch(*current) : 0,
      mix.peak,
      notes.size(),
      clock.running,
      clock.step_index(),
      project.tempo_at(now, 0)
  };
}

snapshot instrument::read_meters(meter_sink& sink, node_id pad) noexcept {
  const auto status = inspect(pad);
  mix.peak = 0;
  if (loaded) {
    control_values scratch;
    const auto global = shared();
    const auto* frame = status.current ? &status.current->controls : global.last;
    for (unsigned i = 0; i < loaded->movements.nodes.size(); ++i) {
      const auto& mod = loaded->movements.nodes[i].spec();
      if (!status.current && mod.kind() == module_kind::steps && mod.base.on() &&
          reads_beat(mod.base) && (clock.running || project.playing())) {
        // The last note still drives shared returns. Before the first note,
        // show where the song would enter the row with its saved Shift.
        motion_memory idle;
        if (!frame) {
          idle.follow_beat(sampled_beat, mod.base);
        }
        const auto& position = frame ? frame->history[i] : idle;
        if (position.marker >= 0) {
          sink.variation(mod.id, unsigned(position.marker), 0);
        }
      }
      if (song_contour(mod.base) && mod.base.on() &&
          (status.current || clock.running || project.playing())) {
        const auto& line = drawing_as<contour_shape>(mod.drawing);
        const double at = frame ? frame->history[i].marker : -1;
        sink.cursor(
            mod.id, at >= 0 ? at : song_position(mod.base, line, sampled_beat, sampled_seconds)
        );
      }
      if (!reads_trigger(mod.base)) {
        continue;
      }
      const auto meter = std::exchange(controllers.triggers[i], {});
      if (mod.base.on()) {
        sink.levels(mod.id, meter.peak, meter.fired ? 1 : 0);
        if (mod.kind() == module_kind::contour && frame && frame->history[i].edge.fired >= 0) {
          sink.cursor(mod.id, frame->history[i].marker);
        }
      }
    }
    const auto report_shared = [&](const target& controls) {
      if (global.last) {
        report(sink, controls, controls.read(scratch, global, &sink).values);
      }
    };
    if (status.current) {
      if (const auto* drum = status.current->drum) {
        const auto& controls = loaded->controls_for(*drum);
        const auto root =
            controls.read(scratch, stroke::shared, status.current->controls, nullptr, &sink);
        report(sink, controls, root.values);
      }
      std::array<const voice*, limits::voices> held;
      unsigned count = 0;
      for (unsigned i = 0; i < notes.size(); ++i) {
        const auto& v = notes[i];
        if ((!pad || v.playing.trigger.pad == pad) && v.held(now)) {
          held[count++] = &v;
        }
      }
      const auto fingers = std::span(held).first(count);

      for (unsigned slot = 0; slot < loaded->movements.nodes.size(); ++slot) {
        const auto& movement = loaded->movements.nodes[slot];
        const auto settings =
            movement.read(scratch, stroke::shared, status.current->controls, nullptr, &sink);
        report(sink, movement, settings.values);
        const auto& m = settings.values;
        if (m.kind() == module_kind::lfo && m.on()) {
          const bool multi = status.count > 1 && controllers.per_note(slot);
          measure_lfo(
              sink, movement.spec(), slot, *status.current, fingers.first(multi ? count : 0)
          );
          continue;
        }
        if (!m.on() || (m.kind() != module_kind::variation && m.kind() != module_kind::steps)) {
          continue;
        }
        // two fingers can reach different steps even on the same key.
        const auto position = [&](const voice& v) {
          if (m.kind() == module_kind::variation) {
            return v.variation_step(m);
          }
          if (movement.remembers_input()) {
            const double at = v.controls.history[slot].marker;
            return at < 0 ? unsigned(m.slots()) : unsigned(at);
          }
          if (&v == status.current) {
            return step_at(m);
          }
          control_values other;
          return step_at(movement.read(other, stroke::shared, v.controls).values);
        };
        unsigned steps = 0;
        for (const auto* v : fingers) {
          if (const auto at = position(*v); at < m.slots()) {
            steps |= 1u << at;
          }
        }
        sink.variation(movement.spec().id, position(*status.current), steps);
      }
    }
    report_shared(loaded->output);
    for (const auto& link : loaded->streams) {
      sink.levels(link.id, link.from->maximum, link.to->maximum);
      if (link.board) {
        const auto peaks = std::exchange(link.board->peaks, {});
        sink.outlets(link.id, peaks);
      } else if (const auto cut = link.tape.cut(rate); cut.length > 0) {
        sink.captured(link.id, cut);
      }
    }
    for (auto& input : loaded->taps) {
      input.maximum = 0;
      for (auto& listener : input.listeners) {
        const bool active = listener.settings.base.on();
        const auto in = std::exchange(listener.state.input_peak, 0.);
        const auto out = std::exchange(listener.state.output_peak, 0.);
        sink.levels(listener.settings.id, active ? in : 0, active ? out : 0);
      }
    }
    for (auto& effect : loaded->bus) {
      report_shared(effect.controls);
      measure(sink, effect, mix.listening().solo ? 1 : 0, true);
    }

    // a short send may already have ended, or belong to a different pad.
    const auto send_peak = [&](const target& control, double& peak) {
      if (peak > 0) {
        sink.outlets(control.spec().id, std::array{std::exchange(peak, 0.)});
      }
    };

    // the newest note can miss a key split or play only the repeated attack.
    // each layer follows its own most recent sounding voice.
    for (unsigned i = 0; i < loaded->paths.size(); ++i) {
      auto& layer = loaded->paths[i];
      for (const auto& send : layer.sends) {
        send_peak(send.controls, layer.send_peaks[send.destination]);
      }
      for (auto& copy : layer.copies) {
        send_peak(copy.controls, copy.peak);
      }

      if (!measured[i] || (pad && layer.data.pad != pad)) {
        continue;
      }
      bool newest = true;
      for (unsigned n = notes.size(); n > 0; --n) {
        const auto& note = notes[n - 1];
        if (note.playing.origin() != layer.origin()) {
          continue;
        }
        const auto slot = *measured[i];
        if (note.active[i] && note.slot == slot % limits::voices) {
          show_layer(sink, layer, {note, slot}, now, rate, current_pitch(note), newest);
          break;
        }
        newest = false;
      }
    }
  }

  return status;
}

} // namespace knf::player
