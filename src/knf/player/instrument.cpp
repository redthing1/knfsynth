#include "knf/player/instrument.hpp"
#include "knf/dsp/signal.hpp"

#include <algorithm>
#include <bit>
#include <utility>

namespace knf::player {

instrument::instrument(double sample_rate, note_listener* listener)
    : rate(
          std::isfinite(sample_rate) ? std::clamp(sample_rate, minimum_rate, maximum_rate)
                                     : 48000.
      ),
      events(listener), played(listener), mix(rate) {}

void instrument::fire(note key, const step* event, key_owner owner) noexcept {
  const auto& sound = loaded->sound;
  const auto& pattern = loaded->sequence;
  const auto* pad = key.pad ? loaded->find_pad(key.pad) : nullptr;
  if (!pad && !sound.pads.empty()) {
    for (const auto& candidate : sound.pads) {
      if (!key.pad && candidate.key == key.key) {
        pad = &candidate;
        key.pad = pad->settings.id;
        key.alternate = key.alternate || key.velocity <= pad->settings.base.alt_max();
        break;
      }
    }
    if (!pad) {
      return;
    }
  }
  if (pad) {
    key.key = int(pad->settings.base.note());
  } else if (key.pad) {
    return;
  }

  // an editor audition uses the step's clock and gate. its key still
  // belongs to the editor, so stopping the loop leaves it alone.
  const auto* source = key.preview ? loaded->find_step(key.preview) : event;
  if (key.preview && !source) {
    return;
  }
  const tempo pace{project.tempo_at(now, pattern.clock.base.bpm())};
  const double phase =
      key.preview
          ? pace.onset(
                source->position, pattern.clock.base.swing(), source->settings.base.offset()
            )
          : (event ? clock.position : now) / rate;
  // Only the pattern owns ties. A one-shot preview must still release.
  const bool tied = event && event->tied(pattern.grid.steps);
  if (tied && std::ranges::any_of(notes.inputs(), [&](const auto& held) {
        return held.from_pattern() && held.trigger.id == key.id && held.gate == indefinite;
      })) {
    return;
  }
  const frame end = source && !tied
                        ? now + std::llround(pace.seconds(source->settings.base.hold()) * rate)
                        : indefinite;
  strike hit{{key, end, owner}, pad, phase};
  if (pad && source) {
    hit.key.transpose(int(source->settings.base.pitch()));
  }

  if (key.channel && receive(key)) {
    return;
  }
  const bool audible = direct(key.pad);
  if (audible || clocked_input()) {
    control_end = now;
  }
  initialize(notes.press(hit, sound.output.base, now, rate, audible), source);
  if (events && (source || pad)) {
    events->struck(hit.key.trigger, 0);
  }
}

void instrument::initialize(voice* fresh, const step* event) noexcept {
  if (!fresh) {
    return;
  }
  latest = fresh;
  if (event) {
    fresh->hold(loaded->sound.modulators, event->holds);
  }

  // anchor Random to the pad's parts across key mapping, reordering and
  // Repeat bypass. only the paths that own this attack should reset.
  const auto origin = fresh->playing.origin();
  node_id first{};
  for (auto& layer : loaded->paths) {
    if (layer.data.pad != origin.pad) {
      continue;
    }
    const auto id = layer.data.settings.id;
    first = first ? std::min(first, id) : id;
    if (layer.origin() == origin) {
      layer.start(*fresh);
    }
  }
  fresh->controls.input(ids::random) =
      signal::dice(fresh->seed() + first * 0x21f0aaadu) * 2 - 1;

  if (fresh->playing.owner == key_owner::audition) {
    audition_contact(*fresh);
  }
}

// capture the ridge with the preview key. moving the headphones must
// never change an existing attack.
void instrument::audition_contact(const voice& note) noexcept {
  const auto& heard = mix.listening();
  auto tap = heard.strike;
  if (!tap.hand) {
    const auto* target = heard.outlet ? loaded->find(heard.probe) : nullptr;
    if (!target) {
      return;
    }
    tap.hand = target->kind() == module_kind::take ? target->trigger_from : target->id;
    tap.mask = heard.outlet;
  }

  const auto it = loaded->index.find(tap.hand);
  if (it == loaded->index.end()) {
    return;
  }
  const auto& hand = it->second;
  if (!hand.generator || hand.module->kind() != module_kind::contact ||
      hand.owner->origin() != note.playing.origin()) {
    return;
  }

  // a timed hit through the instrument keeps its place in the phrase.
  // hear a single raw hit as soon as the player points.
  const bool bare = heard.probe == tap.hand && !heard.strike.hand;
  if (!hand.module->values(note.scope).clock() && !(bare && std::has_single_bit(tap.mask))) {
    return;
  }
  hand.owner->each_member(note, [&](part_voice member) {
    hand.generator->voices.tap_contact(member.slot, tap.mask);
  });
}

void instrument::end_auditions() noexcept {
  if (notes.end_auditions(now, rate)) {
    control_end = now;
    expire_inputs();
  }
}

void instrument::note_on(note key, bool when_idle, unsigned repeat_step) noexcept {
  if (!loaded || key.key < 0 || key.key > 127 || key.velocity < 1 || key.velocity > 127) {
    return;
  }
  // an audition can borrow the performance, including rests in the
  // arrangement. a release tail alone still permits a fresh test note.
  if (when_idle) {
    const auto held = [this](const key_state& input) {
      return input.owner == key_owner::player && input.gate > now;
    };
    if (clock.running || project.playing() || std::ranges::any_of(notes.inputs(), held)) {
      return;
    }
  }

  // a host key can arrive exactly on a scheduled release, before the next render.
  if (now == control_end) {
    expire_inputs();
  }
  if (repeat_step) {
    if (when_idle) {
      audition_repeat(key, repeat_step);
    }
    return;
  }
  if (!when_idle) {
    end_auditions();
  }
  fire(key, nullptr, when_idle ? key_owner::audition : key_owner::player);
}

void instrument::note_off(node_id id, bool cut) noexcept {
  if (loaded) {
    const auto released = notes.release(id, now);
    if (released.voice || (released.input && clocked_input())) {
      control_end = now;
    }
    if (released.input) {
      expire_inputs();
    }
    if (cut) {
      for (unsigned i = 0; i < notes.size(); ++i) {
        auto& v = notes[i];
        if (!v.playing.from_pattern() && (!id || v.playing.trigger.id == id)) {
          control_end = now;
          v.fade.begin(now, rate);
        }
      }
    }
  }
}

void instrument::pitch_bend(double semitones) noexcept {
  if (std::isfinite(semitones)) {
    live.bend = std::clamp(semitones, -96., 96.);
  }
}

void instrument::aftertouch(double value) noexcept {
  if (std::isfinite(value)) {
    live.pressure = signal::unit(value);
  }
}

void instrument::key_pressure(node_id id, std::optional<double> value) noexcept {
  if (id && (!value || (*value >= 0 && *value <= 1))) {
    notes.key_pressure(id, value, now);
  }
}

void instrument::key_sustain(node_id id) noexcept {
  if (id) {
    notes.key_sustain(id, now);
  }
}

void instrument::key_tuning(node_id id, double semitones) noexcept {
  if (id && semitones >= -120 && semitones <= 120) {
    notes.key_tuning(id, semitones, now);
  }
}

void instrument::mod_wheel(double value) noexcept {
  if (std::isfinite(value)) {
    live.wheel = signal::unit(value);
  }
}

void instrument::sync(transport change) noexcept {
  if (loaded) {
    const auto previous = beats();
    const bool playing = project.playing();
    project.sync(change, now, rate, loaded->sequence.clock.base.bpm());
    if (!playing && project.playing()) {
      end_auditions();
    }
    if (clock.running || !loaded->repeats.empty()) {
      const auto next = beats();
      if (!loaded->repeats.empty() && std::abs(next.first - previous.first) > .5 * next.step) {
        align_rules(previous);
      }
      if (std::abs(next.step - previous.step) > 1e-12 || next.change != previous.change) {
        control_end = now;
      }
    }
  }
}

void instrument::loop(bool play) noexcept {
  // hiding an idle editor must not restart variation in a live performance.
  if (!play && !clock.running) {
    return;
  }
  if (play && loaded) {
    end_auditions();
  }
  if (clock.running && loaded) {
    notes.release(0, now, true);
    expire_inputs();
    if (play) {
      // jumping to a new phrase retires only the previous loop's voices.
      // ordinary stop still lets their full release envelopes play.
      for (unsigned i = 0; i < notes.size(); ++i) {
        if (notes[i].playing.from_pattern()) {
          notes[i].fade.begin(now, rate);
        }
      }
    }
  }

  control_end = now;
  clock.rewind(play);
  notes.reset_sequence();
}

void instrument::panic() noexcept {
  control_end = now;
  clock.rewind(false);
  notes.reset();
  latest = nullptr;
  have_tail = false;
  controllers.panic();
  if (loaded) {
    loaded->reset_listeners();
    for (auto& rule : loaded->repeats) {
      end_cycle(rule);
      rule.cycle = {};
    }
    mix.reset(loaded->bus);
  }
  played.stop(now);
}

void instrument::reset() noexcept {
  // a host may have played silence for an arbitrary time before starting a bounce.
  // unlike a live panic, its reset restarts every free clock and random sequence.
  panic();
  now = control_start = control_end = 0;
  controllers.running = {};
  live = {};
  project = {};
  notes.reset_sequence();
  if (loaded) {
    for (auto& layer : loaded->paths) {
      layer.reset();
    }
  }
}

unsigned instrument::held_audio(node_id id, std::span<float> samples) const noexcept {
  if (!loaded) {
    return 0;
  }
  const auto& links = loaded->streams;
  const auto link = std::ranges::find(links, id, &receive_link::id);
  return link == links.end() ? 0 : link->tape.extract(samples);
}

void instrument::solo(const solo_selection& selection) noexcept {
  if (loaded) {
    mix.solo(selection, loaded->paths, loaded->bus);
  }
}

void instrument::compare_power(node_id id, stroke scope) noexcept {
  if (auto previous = std::exchange(held_switch, {})) {
    set(*previous);
  }
  const auto* module = id && loaded ? loaded->find(id) : nullptr;
  const auto* on = module ? port(module->kind(), "on") : nullptr;
  if (!on) {
    return;
  }

  const auto index = unsigned(on - ports(module->kind()).data());
  const auto original = module->stored(index, scope);
  const double next = module->values(scope).on() ? 0 : 1;
  if (set({id, index, scope, next})) {
    held_switch = {id, index, scope, original};
  }
}

void instrument::freeze(node_id id, bool down) noexcept {
  if (!loaded) {
    return;
  }
  for (auto& effect : loaded->bus) {
    const auto& spec = effect.controls.spec();
    if ((spec.id == id || (!id && !down)) && has_feedback_path(spec.kind())) {
      effect.processor.freeze(spec.kind(), down);
    }
  }
}

void instrument::listen(
    node_id id, unsigned outlet, double hz, contact_selection strike
) noexcept {
  const auto* point = id && loaded ? loaded->find(id) : nullptr;
  // keep the selected excitation independent of the observation point.
  if (strike.hand) {
    const auto* hand = loaded ? loaded->find(strike.hand) : nullptr;
    strike.mask &= (1u << limits::contacts) - 1u;
    if (!hand || hand->kind() != module_kind::contact || !strike.mask) {
      strike = {};
    }
  }
  mix.listen(point, outlet, !now, hz, strike);
}

bool instrument::listen_cycle(
    node_id id, drawing_data& wave, contact_selection strike
) noexcept {
  if (!loaded) {
    return false;
  }
  const auto found = loaded->index.find(id);
  auto* source = found == loaded->index.end() ? nullptr : found->second.generator;
  if (!source || !source->voices.isolate(wave)) {
    return false;
  }
  listen(id, source_taps::cycle, 0., strike);
  return true;
}

bool instrument::set(const edit& change) noexcept {
  if (!loaded) {
    return false;
  }

  const auto result = loaded->set(change);
  if (result == edit_result::rejected) {
    return false;
  }
  // a tap or an automation write owns the switch from this point on.
  if (held_switch && change.id == held_switch->id && change.port == held_switch->port &&
      change.scope == held_switch->scope) {
    held_switch.reset();
  }

  if (result == edit_result::mode_changed) {
    notes.change_mode(loaded->sound.output.base, now, rate);
  } else if (result == edit_result::strokes_changed) {
    change_strokes(*loaded->index.find(change.id)->second.owner);
  } else if (
      result == edit_result::input_changed || result == edit_result::rule_changed ||
      result == edit_result::length_changed
  ) {
    for (auto& rule : loaded->repeats) {
      if (rule.settings.id != change.id) {
        continue;
      }
      if (result != edit_result::length_changed) {
        control_end = now;
        if (result == edit_result::input_changed || rule.plays_notes() ||
            !rule.settings.base.on()) {
          release_rule(change.id);
        }
      }
      end_cycle(rule);

      // editing the length or source of attacks preserves the accent phase.
      if (result == edit_result::rule_changed) {
        rule.cycle = {};
        if (ports(module_kind::repeat)[change.port].field == param::on) {
          for (auto& layer : loaded->paths) {
            if (layer.rule == &rule) {
              layer.rebind(notes);
            }
          }
        }
        if (!rule.settings.base.on()) {
          resume_direct(nullptr, change.id);
        }
      }
      break;
    }
  } else if (result == edit_result::event_changed) {
    reconcile_ties();
  } else if (result == edit_result::timing_changed) {
    control_end = now;
    clock.rebuild(loaded->sequence, rate, project.tempo_at(now, 0));
  }
  return true;
}

bool instrument::exchange_holds(node_id id, std::vector<held_value>& values) noexcept {
  return loaded && loaded->exchange_holds(id, values);
}

bool instrument::replace_drawing(node_id id, stroke scope, drawing_data& data) noexcept {
  return loaded && loaded->replace_drawing(id, scope, data);
}

double instrument::key_pitch(const voice& note, double time) const noexcept {
  return note.pitch(time, rate) + loaded->sound.output.base.tune() + live.bend;
}

double instrument::sounding_pitch(const voice& note, double key) const noexcept {
  if (!note.drum) {
    return key;
  }
  const auto& controls = loaded->controls_for(*note.drum);
  control_values scratch;
  const auto root = controls.read(scratch, stroke::shared, note.controls).values.note();
  const auto base = controls.spec().base.note();
  return key + (note.playing.pitch_from(root) - note.playing.pitch_from(base));
}

void instrument::begin_interval() noexcept {
  // Sample the full mix once, before any source or branch runs. The same
  // route can point upstream, downstream or back to the emitter itself.
  for (auto& output : loaded->movements.outputs) {
    const auto& node = loaded->bus[output.slot];
    const auto& spec = node.controls.spec();
    output.active = has_motion_output(spec.kind()) && spec.base.on();
    output.value = output.active ? node.processor.control_output(0) : 0;
  }
  for (auto& input : loaded->taps) {
    input.publish();
  }
  expire_inputs();
  if (clock.running) {
    clock.follow(
        rate * tempo{project.tempo_at(now, loaded->sequence.clock.base.bpm())}.seconds()
    );
  }
  while (const auto* event = clock.next()) {
    const auto& hit = event->settings;
    fire(
        {hit.id, int(hit.base.key()), int(hit.base.v()), event->pad, event->alternate},
        event,
        key_owner::pattern
    );
  }

  // a host may request just part of this interval. only a timed event or
  // the end of our control period can move the modulation sampling point.
  notes.decay_energy(now - control_start, rate);
  control_start = now;
  const auto available = notes.available(clock.available(dsp::quantum), now);
  control_end = now + trigger_rules(available);

  // Rank simultaneous attacks together, with each repeat on its own keyboard.
  for (auto& layer : loaded->paths) {
    if (!layer.data.pad && layer.data.settings.base.key_role()) {
      layer.held = notes.held_chord(layer.origin(), now);
    }
  }
}

bool instrument::play_voice(voice& v, const render_time& time, unsigned pass) noexcept {
  if (v.fade.ended(time.first)) {
    return false;
  }

  const auto& output = loaded->sound.output.base;
  const double velocity =
      signal::touch(v.playing.trigger.velocity / 127., output.velocity(), output.floor());
  // Key follows the written note. A route from Key to the pad can't feed itself.
  if (!pass) {
    v.follow_bend(time, live.bend);
  }
  const double written = key_pitch(v, time.midpoint());
  if (!pass) {
    controllers.apply(v, *loaded, time, written);
    v.active.reset();
  }
  const double key = sounding_pitch(v, written);
  std::array<double, dsp::quantum> ratios;
  const auto glide = v.glide(time, ratios);

  const auto origin = v.playing.origin();
  bool alive = false;
  bool control_tail = false;
  for (const unsigned i : loaded->passes[pass].paths) {
    auto& layer = loaded->paths[i];
    if (layer.origin() != origin) {
      continue;
    }

    layer.each_member(v, [&](part_voice member) {
      // a member tap follows the same signal the part is sending. keep all
      // other members running so releasing the tap returns to the live mix.
      auto listen = mix.listening();
      const bool isolated = listen.probe == layer.data.settings.id && listen.outlet &&
                            listen.outlet <= layer.timing.size() / limits::voices;
      const bool heard = !isolated || listen.outlet == member.index() + 1;
      if (!heard) {
        listen.probe = 0;
      }
      listen.measure = heard && !measured[i];

      const note_input input{member, key, velocity, v.controls.history, glide};
      const auto state = render_path.render(layer, input, time, listen, part_buffer);
      if (state == activity::sounding) {
        if (listen.measure) {
          measured[i] = member.slot;
        }
        v.energy += mix.sum(layer, part_buffer, member, notes.index(v), time);
        v.active.set(i);
      }
      alive |= state == activity::sounding || state == activity::waiting;
      control_tail |= state == activity::controls;
    });
  }

  if (alive || !control_tail || latest != &v) {
    return alive;
  }

  // an inaudible key can still modulate a shared effect through a last-note route.
  return controllers.drives_last(loaded->output) ||
         std::ranges::any_of(loaded->bus, [this](const insert& effect) {
           return controllers.drives_last(effect.controls);
         });
}

shared_controls instrument::shared() noexcept {
  shared_controls controls;
  controls.last = latest ? &latest->controls : have_tail ? &tail : nullptr;
  for (unsigned n = notes.size(); n > 0; --n) {
    const auto& note = notes[n - 1];
    if (note.active.none()) {
      continue;
    }
    controls.sounding[controls.count++] = &note.controls;
    if (!controls.held && note.held(control_start)) {
      controls.held = &note.controls;
    }
  }
  return controls;
}

void instrument::render(std::span<float> left, std::span<float> right) noexcept {
  if (!loaded || left.size() != right.size()) {
    std::fill(left.begin(), left.end(), 0);
    std::fill(right.begin(), right.end(), 0);
    return;
  }

  while (!left.empty()) {
    if (now == control_end) {
      begin_interval();
    }
    const auto frames = unsigned(std::min<std::size_t>(left.size(), control_end - now));
    render_time time{rate, now, frames, control_start, control_end};
    time.pulse = beats();
    if (now == control_start) {
      // resampling a host clock in two pieces can round the same beat
      // differently and restart a downstream ramp halfway through.
      const double middle = time.midpoint();
      const double local = (clock.position + (middle - now)) / rate;
      sampled_beat = time.pulse.first + time.pulse.elapsed(middle - now);
      sampled_seconds = project.seconds_at(middle, rate, local, clock.running);
    }
    time.beat = sampled_beat;
    time.song_seconds = sampled_seconds;

    // the mean tempo gives the exact distance along a linear ramp, including
    // intervals split by a MIDI event or the end of a host buffer.
    time.bpm = project.tempo_at(now + (frames - 1) * .5, loaded->sequence.clock.base.bpm());

    const auto stolen = notes.take_stolen();
    mix.begin(frames, loaded->inputs.count(), stolen);
    for (auto& input : loaded->taps) {
      input.audio.begin(frames, stolen, rate);
    }
    if (notes.size() || have_tail) {
      controllers.sample(*loaded, time, live);
    }
    // render newest first. only measure the sounding voice that the
    // editor follows for each part, including the two sides of a key split.
    std::fill_n(measured.begin(), loaded->paths.size(), std::nullopt);
    // Sum a sender over the whole chord before any voice reads it. Retire
    // notes only on the final pass, after every path has seen the same keys.
    std::bitset<limits::voices> survivors;
    for (unsigned pass = 0; pass < loaded->passes.size(); ++pass) {
      // A soundboard stays awake with the keys up. A pass starts only
      // after its senders are complete, before any mic reads the result.
      for (auto* link : loaded->passes[pass].boards) {
        control_values adjusted;
        const auto model = link->bank->read(adjusted, shared());
        link->board->excite(model.values, link->from->audio, rate, frames);
      }
      unsigned first_key = notes.size();
      for (unsigned n = notes.size(); n > 0; --n) {
        auto& note = notes[n - 1];

        // only adjacent keys struck together can predict a shared scan.
        // an earlier chord still releasing has its own playback position.
        if (auto* scans = loaded->scans.get()) {
          if (n == first_key) {
            const auto origin = note.playing.origin();
            --first_key;
            while (first_key && notes[first_key - 1].start == note.start &&
                   notes[first_key - 1].playing.origin() == origin) {
              --first_key;
            }
          }
          scans->keys_left = n - first_key;
        }

        const bool active = play_voice(note, time, pass);
        if (pass + 1 < loaded->passes.size()) {
          if (active) {
            survivors.set(n - 1);
          }
        } else if (!active && (!pass || !survivors[n - 1])) {
          if (latest == &note) {
            tail = note.controls;
            tail_pressure = note.playing.pressure;
            have_tail = true;
            latest = nullptr;
          }
          notes.retire(n - 1);
        }
      }
    }

    if (!latest && have_tail) {
      controllers.apply(tail, loaded->modulation(), tail_pressure, time);
    }

    // A synced delay targets one time for the entire control interval. Splitting
    // it at a host buffer boundary must not move the read head during a ramp.
    const double bus_bpm =
        project.tempo_at(time.midpoint() - .5, loaded->sequence.clock.base.bpm());
    mix.finish(
        loaded->bus, shared(), loaded->output, bus_bpm, left.first(frames), right.first(frames)
    );
    // Preserve the signed channels before follower detection and clearing.
    for (auto& link : loaded->streams) {
      if (!link.board) {
        link.tape.write(link.from->audio, frames);
      }
    }
    for (auto& input : loaded->taps) {
      input.finish(rate, frames);
    }

    if (!loaded->repeats.empty()) {
      advance_rules(frames);
    }

    now += frames;
    if (clock.running) {
      clock.position += frames;
    }
    left = left.subspan(frames);
    right = right.subspan(frames);
  }
}
} // namespace knf::player
