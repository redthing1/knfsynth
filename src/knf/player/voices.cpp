#include "knf/player/voices.hpp"
#include "knf/dsp/block.hpp"
#include "knf/dsp/signal.hpp"

#include <algorithm>
#include <bit>
#include <limits>
#include <numeric>
#include <type_traits>

namespace knf::player {

namespace {
struct held_positions {
  static_assert(row_lengths <= std::numeric_limits<unsigned>::digits);
  unsigned slots{};
  std::array<unsigned, row_lengths> occupied{};

  void add(const voice& v) noexcept {
    slots |= 1u << v.held_slot;
    for (unsigned n = 2; n < occupied.size(); ++n) {
      occupied[n] |= 1u << v.rotated[n];
    }
  }

  void assign(voice& v, rotations& cursor) const noexcept {
    v.held_slot = std::countr_one(slots);
    for (unsigned n = 2; n < occupied.size(); ++n) {
      // wrap to the first free place. a full row shares the next place.
      unsigned place = cursor[n];
      const auto available = ~occupied[n] & ((1u << n) - 1);
      if (available) {
        const auto forward = available & (~0u << place);
        place = std::countr_zero(forward ? forward : available);
      }

      v.rotated[n] = std::uint8_t(place);
      cursor[n] = std::uint8_t(place + 1 == n ? 0 : place + 1);
    }
  }
};

double choke_gain(const control_values& receiver, int velocity) noexcept {
  return signal::retained_gain(velocity, receiver.cut_at());
}
} // namespace

double key_state::pitch_from(double base) const noexcept {
  return std::clamp(base + shift, 0., 127.);
}

void key_state::transpose(int semitones) noexcept {
  // Only the resulting key is bounded. Repeat or a moving pad root can
  // bring the full written interval back into range.
  shift += semitones;
  trigger.key = int(pitch_from(root));
}

void voice_fade::begin(frame now, double rate, std::optional<touch> hit) noexcept {
  const auto [ms, retained] = hit.value_or(touch{8, 0});
  const double length = rate * (ms * .001);
  if (target == 0 && now - start + length >= duration) {
    return;
  }

  // fresh touches combine even inside an unfinished ramp. never lift a fading tail.
  stopping = stopping || !hit;
  move(now, length, target * retained);
}

// a strike owns its values. editing the next pass can discard the whole grid.
void voice::hold(
    std::span<const module_spec> mods, std::span<const held_value> holds
) noexcept {
  for (const auto& [target, value] : holds) {
    const auto it = std::ranges::find(mods, target, &module_spec::id);
    if (it != mods.end()) {
      const unsigned slot = unsigned(it - mods.begin());
      controls.held[slot] = true;
      locks[slot] = value;
    }
  }
}

unsigned voice::variation_step(const control_values& m) const noexcept {
  const unsigned length = unsigned(m.slots());
  switch (variation_order(m.order())) {
  case variation_order::held:
    return held_slot % length;
  case variation_order::rotate:
    return rotated[length];
  case variation_order::key:
    return unsigned(playing.trigger.key) % length;
  default:
    return turn % length;
  }
}

// Land the first change within one control interval, then follow the
// controller's cadence up to one 60 Hz frame per reading.
void expression_ramp::follow(const render_time& time, double value, bool onset) noexcept {
  if (onset || start == indefinite) {
    start = time.now;
    duration = 0;
    initial = target = value;
  } else if (value != target) {
    const double limit = duration ? time.rate / 60 : dsp::quantum;
    move(time.now, std::min(double(time.now - start), limit), value);
  }
}

double expression_ramp::correction(
    const render_time& time, std::optional<double> value
) noexcept {
  if (!value) {
    start = indefinite;
    return 0;
  }
  // An isolated edit is immediate. The destination already joins
  // consecutive control intervals. Only fill the space between readings.
  const bool idle = start == indefinite || time.now - start > time.rate / 30;
  follow(time, *value, idle && *value != target);
  return duration <= dsp::quantum ? 0 : offset(time.midpoint());
}

void voice::follow_bend(const render_time& time, double bend) noexcept {
  pitch_wheel.follow(time, bend, time.now == start);
  finger.follow(time, playing.tuning, time.now == glide_at);
}

double voice::pitch(double time, double rate) const noexcept {
  if (drum) {
    return playing.pitch_from(drum->settings.base.note()) + playing.tuning +
           finger.offset(time) + pitch_wheel.offset(time);
  }
  const auto [key, tuning] = position(time, rate);
  return key + tuning + pitch_wheel.offset(time);
}

std::span<const double> voice::glide(
    const render_time& time, std::span<double> ratios
) const noexcept {
  const bool sliding =
      glide_ms && !drum && (time.first - glide_at) * 1000 < glide_ms * time.rate;
  if (!sliding && finger.settled(time.first) && pitch_wheel.settled(time.first)) {
    return {};
  }
  // Controls read the midpoint of the whole interval. The clocks also
  // follow the path between those readings, including each snapped pitch.
  const double centre = pitch(time.midpoint(), time.rate);
  for (unsigned i = 0; i < time.frames; ++i) {
    const double key = pitch(time.now + i + .5, time.rate);
    ratios[i] = std::exp2((key - centre) / 12.);
  }
  return ratios.first(time.frames);
}

played_pitch voice::position(double time, double rate) const noexcept {
  const double key = playing.trigger.key;
  const double tuning = playing.tuning + finger.offset(time);
  if (!glide_ms) {
    return {key, tuning};
  }

  const double progress = (time - glide_at) * 1000 / rate / glide_ms;
  if (progress >= 1) {
    return {key, tuning};
  }

  // Follow the frets with the finger. Per-note expression stays continuous.
  return {
      signal::glide_key(glide_from.key, key, progress, glide_snap),
      tuning + (glide_from.tuning - tuning) * signal::unit(1 - progress)
  };
}

void voice::retarget(
    key_state key, std::optional<played_pitch> from, frame time, const control_values& output
) noexcept {
  playing = key;
  pressure = {};
  glide_from = from.value_or(played_pitch{});
  glide_at = time;
  // Capture the gesture at each change of key, including the way back.
  glide_ms = from ? output.glide() : 0;
  glide_snap = output.glide_snap();
  controls.input(ids::velocity) = key.trigger.velocity / 127.;
  controls.input(ids::key) = signal::key_position(key.trigger.key);
}

voices::voices() noexcept {
  std::iota(order.begin(), order.end(), 0u);
}

chord voices::held_chord(voice_origin origin, frame now) const noexcept {
  chord result;
  for (unsigned i = 0; i < count; ++i) {
    const auto& v = (*this)[i];
    if (v.held(now) && v.playing.origin() == origin) {
      const int key = v.playing.trigger.key;
      result.low = std::min(result.low, key);
      result.high = std::max(result.high, key);
    }
  }
  return result;
}

void voices::reset() noexcept {
  count = 0;
  stolen = 0;
  keys = 0;
  lead = nullptr;
}

voices::sequence& voices::sequence_for(voice_origin origin) noexcept {
  for (unsigned i = 0; i < used; ++i) {
    if (sequences[i].origin == origin) {
      return sequences[i];
    }
  }
  sequences[used] = {origin};
  return sequences[used++];
}

void voices::retain_sequences(std::span<const part> parts) noexcept {
  // follow a pad by id across a live remap. removed rules must free their places.
  const auto removed = [&](const sequence& s) {
    return std::ranges::none_of(parts, [&](const part& layer) {
      return layer.pad == s.origin.pad && (!s.origin.rule || s.origin.rule == layer.rule);
    });
  };
  auto first = sequences.begin();
  used = unsigned(std::remove_if(first, first + used, removed) - first);
}

void voices::retire(unsigned position) noexcept {
  const auto slot = order[position];
  if (lead == &pool[slot]) {
    lead = nullptr;
  }

  std::move(order.begin() + position + 1, order.begin() + count, order.begin() + position);
  order[--count] = slot;
}

// Remember a few cycles across zero crossings. Keep the same decay
// when the host splits an interval or a note shortens it.
void voices::decay_energy(frame elapsed, double rate) noexcept {
  if (!count || !elapsed) {
    return;
  }
  const double decay = std::exp2(-elapsed / (.006 * rate));
  for (unsigned i = 0; i < count; ++i) {
    auto& energy = (*this)[i].energy;
    energy = energy < 1e-20 ? 0. : energy * decay;
  }
}

unsigned voices::victim(frame now, bool generated) const noexcept {
  unsigned released = count, pedal = count, finger = count;
  for (unsigned i = 0; i < count; ++i) {
    const auto& v = (*this)[i];
    if (!v.held(now)) {
      // Keep a ringing release when a later one is at least 6 dB quieter.
      if (released == count || (v.start < now && v.energy < .25 * (*this)[released].energy)) {
        released = i;
      }
    } else if (!generated || v.playing.rule) {
      // Repeats may take an older repeat, never their sustained parent.
      auto& oldest = v.playing.pedalled ? pedal : finger;
      if (oldest == count) {
        oldest = i;
      }
    }
  }
  if (released < count) {
    return released;
  }
  return pedal < count ? pedal : finger;
}

voice* voices::acquire(unsigned capacity, frame now, bool generated) noexcept {
  while (count >= capacity) {
    const unsigned position = victim(now, generated);
    if (position == count) {
      return nullptr;
    }
    stolen |= 1u << order[position];
    retire(position);
  }

  auto& next = pool[order[count++]];
  next = {};
  next.start = now;
  return &next;
}

void voices::remember(const key_state& key, frame now) noexcept {
  if (!key.from_pattern()) {
    for (unsigned i = 0; i < keys; ++i) {
      if (!held[i].from_pattern() && held[i].trigger.id == key.trigger.id) {
        std::move(held.begin() + i + 1, held.begin() + keys, held.begin() + i);
        --keys;
        release(key.trigger.id, now);
        break;
      }
    }
  }
  if (keys == held.size()) {
    std::move(held.begin() + 1, held.end(), held.begin());
    --keys;
  }
  held[keys++] = key;
}

void voices::release_rule(node_id rule, frame now, std::optional<pad_stroke> input) noexcept {
  for (unsigned i = 0; i < count; ++i) {
    auto& key = (*this)[i].playing;
    if (key.rule == rule && (!input || key.trigger.input() == *input)) {
      key.gate = std::min(key.gate, now);
    }
  }
}

// the parts already have their own DSP. keep the same slot on each path,
// without a new strike, keyboard entry or voice steal.
void voices::share_attack(unsigned position, node_id rule, unsigned capacity) noexcept {
  if (count >= capacity) {
    return;
  }
  static_assert(std::is_trivially_copyable_v<voice>);
  const auto slot = order[count];
  pool[slot] = (*this)[position];
  pool[slot].playing.rule = rule;

  // preserve the age order of every unrelated attack.
  const auto here = order.begin() + position;
  std::move_backward(here, order.begin() + count, order.begin() + count + 1);
  *here = slot;
  ++count;
}

void voices::change_mode(const control_values& output, frame now, double rate) noexcept {
  // changing how the next key plays is never a key-up.
  if (!output.mode()) {
    lead = nullptr;
    return;
  }
  if (lead) {
    return;
  }

  // fold a chord into its newest held voice. leave tails and repeats alone.
  for (unsigned i = count; i > 0; --i) {
    auto& v = (*this)[i - 1];
    const auto& key = v.playing;
    if (key.trigger.pad || key.rule || !v.held(now)) {
      continue;
    }
    if (!lead) {
      lead = &v;
    } else {
      v.fade.begin(now, rate);
    }
  }
}

key_match voices::update_keys(node_id id, frame now, bool automatic, auto update) noexcept {
  // a held key owns future repeats and mono returns. a sounding child
  // follows the same handle until release, even after transposition.
  auto visit = [&](key_state& key) {
    if (key.from_pattern() != automatic || (id && key.trigger.id != id) || key.gate <= now) {
      return false;
    }
    update(key);
    return true;
  };

  key_match found;
  for (unsigned i = 0; i < keys; ++i) {
    found.input |= visit(held[i]);
  }
  for (unsigned i = 0; i < count; ++i) {
    found.voice |= visit((*this)[i].playing);
  }
  return found;
}

bool voices::end_auditions(frame now, double rate) noexcept {
  bool changed = false;
  for (unsigned i = 0; i < keys; ++i) {
    auto& key = held[i];
    if (key.owner == key_owner::audition && key.gate > now) {
      key.gate = now;
      changed = true;
    }
  }
  // a replayed attack can sound without a held key.
  for (unsigned i = 0; i < count; ++i) {
    auto& voice = (*this)[i];
    if (voice.playing.owner == key_owner::audition && !voice.fade.stopping) {
      voice.playing.gate = std::min(voice.playing.gate, now);
      voice.fade.begin(now, rate);
      changed = true;
    }
  }
  return changed;
}

key_match voices::release(node_id id, frame now, bool automatic) noexcept {
  return update_keys(id, now, automatic, [now](key_state& key) { key.gate = now; });
}

void voices::key_pressure(node_id id, std::optional<double> value, frame now) noexcept {
  update_keys(id, now, false, [value](key_state& key) { key.pressure = value; });
}

void voices::key_sustain(node_id id, frame now) noexcept {
  update_keys(id, now, false, [](key_state& key) { key.pedalled = true; });
}

void voices::key_tuning(node_id id, double semitones, frame now) noexcept {
  update_keys(id, now, false, [semitones](key_state& key) { key.tuning = semitones; });
}

void voices::expire(const control_values& output, frame now, double rate) noexcept {
  if (!keys) {
    return;
  }

  auto end = std::remove_if(held.begin(), held.begin() + keys, [=](const auto& key) {
    return key.gate <= now;
  });
  keys = unsigned(end - held.begin());

  if (lead && !keys) {
    lead->playing.gate = now;
    lead = nullptr;
  } else if (lead && lead->playing.gate <= now) {
    // only the top note changed. resume the previous held key without an attack.
    lead->retarget(held[keys - 1], lead->position(now, rate), now, output);
  }
}

voice* voices::press(
    const strike& hit, const control_values& output, frame now, double rate, bool audible
) noexcept {
  remember(hit.key, now);
  return audible ? start(hit, output, now, rate).fresh : nullptr;
}

double voices::resolve_choke_tie(const strike& hit, frame now, bool can_layer) noexcept {
  // a one-way damper acts from the first sample, whichever key arrived first.
  // with one voice the sender keeps priority, even on a light stroke.
  const auto& incoming = *hit.drum;
  double gain = 1;
  for (unsigned i = count; i > 0; --i) {
    const auto& prior = (*this)[i - 1];
    if (prior.start != now) {
      break;
    }
    if (!prior.drum) {
      continue;
    }

    const bool cuts_prior = incoming.cuts(*prior.drum);
    const bool cuts_incoming = prior.drum->cuts(incoming);
    if (cuts_prior == cuts_incoming) {
      continue;
    }
    if (cuts_incoming) {
      gain *= choke_gain(incoming.settings.base, prior.playing.trigger.velocity);
      if (!can_layer || gain == 0) {
        return 0;
      }
    } else if (
        !can_layer || choke_gain(prior.drum->settings.base, hit.key.trigger.velocity) == 0
    ) {
      retire(i - 1);
    }
  }
  return gain;
}

voice_start voices::start(
    const strike& hit, const control_values& output, frame now, double rate
) noexcept {
  const bool grouped = hit.drum && hit.drum->choke;
  const auto capacity = unsigned(output.voices());
  const double gain = grouped ? resolve_choke_tie(hit, now, capacity > 1) : 1;
  if (gain == 0) {
    return {.accepted = true};
  }

  const auto& trigger = hit.key.trigger;
  const bool generated = hit.key.rule != 0;
  const bool mono = !generated && !trigger.pad && output.mode() > 0;

  // an isolated strike has no glide, even if its tuning arrives after note-on.
  const bool continuing = mono && lead;
  const auto from = continuing ? std::optional{lead->position(now, rate)} : std::nullopt;
  if (continuing) {
    if (output.mode() == 2) {
      lead->retarget(hit.key, from, now, output);
      return {.accepted = true};
    }
    lead->fade.begin(now, rate);
  }

  auto* slot = acquire(capacity, now, generated);
  if (!slot) {
    return {};
  }

  const auto& surface = hit.drum ? hit.drum->settings.base : output;
  const bool polyphonic = !trigger.pad && !output.mode();
  const bool restrike = (polyphonic || (hit.drum && !grouped)) && surface.restrike() > 0;

  // only held gates occupy positions. a long tail keeps its own offset without
  // displacing the next chord. audio slots can be stolen or retired independently.
  static_assert(limits::voices < std::numeric_limits<unsigned>::digits);
  const auto origin = hit.key.origin();
  unsigned sounding = 0;
  held_positions positions;
  for (unsigned i = 0; i + 1 < count; ++i) {
    auto& v = (*this)[i];
    const bool local = v.playing.origin() == origin;
    const auto& prior = v.playing.trigger;

    // a repeat on the same pad must leave its sustained parent alone.
    const bool repeated = restrike && local && prior.key == trigger.key;
    const bool choked = grouped && v.drum && hit.drum->cuts(*v.drum) &&
                        (!generated || prior.pad != trigger.pad || local);
    if (repeated || choked) {
      const auto& receiver = repeated ? surface : v.drum->settings.base;
      const double ms = repeated ? receiver.restrike() : receiver.cut_time();
      const double retained = choke_gain(receiver, trigger.velocity);
      if (v.start == now && retained > 0) {
        v.fade.target *= retained;
      } else {
        v.fade.begin(now, rate, voice_fade::touch{ms, retained});
      }
    }

    if (local) {
      sounding |= 1u << v.slot;
      if (v.held(now)) {
        positions.add(v);
      }
    }
  }

  auto& next = *slot;
  next.fade.target = gain;
  next.retarget(hit.key, from, now, output);
  next.phase = hit.phase;
  next.drum = hit.drum;
  next.slot = std::countr_one(sounding);
  // compare alternatives with the same attack, leaving it for the player.
  auto& stream = sequence_for(origin);
  auto cursor = stream.cursor;
  next.turn = stream.next;
  positions.assign(next, cursor);
  if (hit.key.owner != key_owner::audition) {
    ++stream.next;
    stream.cursor = cursor;
  }

  if (trigger.pad) {
    next.scope = trigger.alternate ? stroke::alternate : stroke::main;
  }
  if (mono) {
    lead = &next;
  }
  return {&next, true};
}

unsigned voices::available(unsigned frames, frame now) const noexcept {
  for (unsigned i = 0; i < count; ++i) {
    const auto end = pool[order[i]].playing.gate;
    if (end > now && end < now + frames) {
      frames = unsigned(end - now);
    }
  }
  for (const auto& key : inputs()) {
    if (key.gate > now && key.gate < now + frames) {
      frames = unsigned(key.gate - now);
    }
  }
  return frames;
}
} // namespace knf::player
