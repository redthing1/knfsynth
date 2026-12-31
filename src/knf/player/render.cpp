#include "knf/player/render.hpp"
#include "knf/dsp/effects/phase_match.hpp"
#include "knf/dsp/effects/resonance.hpp"
#include "knf/dsp/signal.hpp"

namespace knf::player {
namespace {

// the amplitude envelope runs on the sample clock. convert its intervals once
// per control block and leave onset, external note-off and effect tails alone.
const control_values& timed_envelope(
    const control_values& amp, double duration, control_values& scratch
) noexcept {
  if (duration == 1.) {
    return amp;
  }
  scratch = amp;
  for (const auto field : {param::a, param::d, param::r}) {
    scratch[field] *= duration;
  }
  return scratch;
}

double tail_ms(std::span<const insert> chain, part_voice member) noexcept {
  const auto& [note, slot] = member;
  double length = 18;
  double release = 0;
  for (const auto& effect : chain) {
    const auto& spec = effect.controls.spec();
    if (dsp::uses_resonant_circuit(spec.kind()) && spec.values(note.scope).on()) {
      // each resonant stage can excite the next one until it settles.
      release += dsp::resonance_tail_ms;
    } else if (
        spec.kind() == module_kind::body || spec.kind() == module_kind::string ||
        spec.kind() == module_kind::snare || spec.kind() == module_kind::comb ||
        spec.kind() == module_kind::mesh
    ) {
      const auto& model = spec.values(note.scope);
      if (model.on()) {
        // decay can be modulated separately for every note. use the tuning that is ringing.
        const auto decay = effect.processor.ringing_decay(slot, spec.kind());
        const auto tail = decay > 0 || !model.has(param::decay) ? decay : model.decay();
        length = std::max(length, tail);
      }
    }
  }
  return length + release;
}

void route_outputs(
    part_audio& audio,
    path& layer,
    unsigned voice,
    const render_time& time,
    node_id probe,
    auto read
) noexcept {
  audio.count = 0;
  if (!layer.outputs) {
    return;
  }

  const auto level = [&](const auto& wire) {
    const auto& settings = read(wire.controls).values;
    return settings.on() ? settings.level() * .01 : 0.;
  };

  auto& timing = layer.timing[voice];
  audio.slew = route_slew(time.rate);
  const auto move = [&](unsigned slot, double& previous, double amount) {
    const double from = timing.attack == onset::started ? previous : amount;
    const group_level send{slot, from, amount};
    previous = send.gain(audio.slew * time.frames);
    return send;
  };

  audio.monitor_send.reset();
  for (unsigned i = 0; i < layer.copies.size(); ++i) {
    auto& copy = layer.copies[i];
    audio.sends[i] = move(copy.destination, copy.levels[voice], level(copy));
    if (copy.controls.spec().id == probe) {
      audio.monitor_send = i;
    }
  }

  std::array<double, limits::bus> levels{};
  levels[layer.destination] = 1;
  unsigned tapped = 0;
  for (const auto& send : layer.sends) {
    if (send.controls.spec().id == probe) {
      tapped = send.destination;
    }
    levels[send.destination] = level(send);
  }

  for (unsigned i = 0; i < layer.outputs; ++i) {
    auto& previous = timing.levels[i];
    if (previous || levels[i]) {
      const auto output = move(i, previous, levels[i]);
      audio.outputs[audio.count++] = output;
      if (tapped && tapped == i) {
        audio.capture = part_audio::probe::group;
        audio.tapped = output;
      }
    }
  }
}

struct note_inserts {
  enum class position { before_amp, after_amp };

  part_audio& audio;
  part_voice member;
  double rate, pitch;
  unsigned frames;
  bool before_amp;
  std::span<dsp::stereo> lanes;
  std::span<const dsp::sample_block> taps;
  std::span<source_send> sends;

  template <unsigned channels>
  bool run(
      insert_renderer<channels>& engine,
      std::span<insert> chain,
      const monitor& listen,
      auto read
  ) const noexcept {
    using processor = insert_renderer<channels>;
    typename processor::block block{
        {&audio.left.dry},
        {&audio.left.tap},
        member.slot,
        frames,
        rate,
        pitch,
        member.note.scope
    };
    if constexpr (channels == 2) {
      block.audio[1] = &audio.right.dry;
      block.tap[1] = &audio.right.tap;
    }
    std::array<typename processor::signal, limits::chain> feeds;
    for (unsigned i = 0; i < lanes.size(); ++i) {
      feeds[i][0] = &lanes[i].left;
      if constexpr (channels == 2) {
        feeds[i][1] = &lanes[i].right;
      }
    }
    block.inputs = std::span(feeds).first(lanes.size());
    block.before_amp = before_amp;
    block.taps = taps;
    const auto result = engine.process(chain, block, listen, read);

    // a source copy skips the chain, but meets the part again at a return.
    // keep the converter phase on the same side of the envelope as the effect.
    auto copies = audio.copies();
    for (unsigned i = 0; i < sends.size(); ++i) {
      auto& match = before_amp ? sends[i].before_amp : sends[i].after_amp;
      typename processor::signal pair{&copies[i].left};
      if constexpr (channels == 2) {
        pair[1] = &copies[i].right;
      }
      match.apply(member.slot, result.depth, pair, frames, rate);
    }
    return result.tapped;
  }
};

double envelope_end(const control_values& amp, double gate, const target& controls) noexcept {
  const double decay = amp.wait() + amp.a() + amp.d();
  // A routed sustain can open again while a key is down. Keep the sources in phase.
  if (!amp.s() && decay <= gate && !controls.modulates(param::s)) {
    return decay;
  }
  return gate + amp.r();
}

} // namespace

void velocity_gain::set(velocity_ramp& ramp, double gain, const render_time& time) noexcept {
  target = gain;
  if (gain != ramp.target) {
    // A fresh attack takes its velocity immediately. A legato change
    // keeps its own timing, even if the next event is one sample away.
    ramp.target = gain;
    ramp.left = ramp.current > 0 ? unsigned(.002 * time.rate) : 0;
    if (ramp.left) {
      ramp.ratio = std::pow(gain / ramp.current, 1. / ramp.left);
    }
  }
  moving = std::min(time.frames, ramp.left);
  for (unsigned i = 0; i < moving; ++i) {
    samples[i] = ramp.current;
    ramp.current *= ramp.ratio;
  }
  ramp.left -= moving;
  if (!ramp.left) {
    ramp.current = gain;
  }
}

void part_audio::apply_envelope(
    const control_values& amp,
    const render_time& time,
    source_window window,
    frame elapsed,
    double gate,
    double& next_amp,
    double tap_gain
) noexcept {
  const signal::envelope env(amp, gate);
  const auto skip = window.skip;
  const auto age = [&](unsigned i) { return 1000. * (elapsed + i) / time.rate; };

  // Follow the new curve from where the old one would have been on this
  // sample. Only a change of shape needs smoothing, even on a short attack.
  double gap = skip || next_amp < 0 ? 0 : next_amp - env(age(0));
  const auto correction = dsp::ramp::to(gap, 0, window.stop, window.remaining);
  next_amp = window.stop == time.frames ? signal::unit(env(age(time.frames)) + gap) : -1.;

  // shift backwards so a delayed onset consumes no samples before its first frame.
  const auto apply = [skip, tap_gain](dsp::source_mix& channel, unsigned i, double level) {
    channel.dry[i] = float(channel.dry[i - skip] * level);
    if (tap_gain > 0) {
      channel.tap[i] = float(channel.tap[i - skip] * level * tap_gain);
    }
  };
  with_layout([&]<bool wide>() {
    env.segment(age(skip), age(window.stop - 1), [&](const auto& curve) {
      for (unsigned end = window.stop; end > skip; --end) {
        const unsigned i = end - 1;
        const double shape = curve(age(i));
        const double level = signal::unit(shape + correction(i)) * amp_touch(i);
        for (auto& band : copies()) {
          band.left[i] = float(band.left[i - skip] * level);
          if constexpr (wide) {
            band.right[i] = float(band.right[i - skip] * level);
          }
        }
        apply(left, i, level);
        if constexpr (wide) {
          apply(right, i, level);
        }
      }
    });
  });

  if (skip || window.stop < time.frames) {
    const auto silence = [&](dsp::source_mix& channel) {
      window.silence_outside(channel.dry, time.frames);
      if (tap_gain > 0) {
        window.silence_outside(channel.tap, time.frames);
      }
    };
    for (auto& band : copies()) {
      window.silence_outside(band.left, time.frames);
      if (stereo) {
        window.silence_outside(band.right, time.frames);
      }
    }
    silence(left);
    if (stereo) {
      silence(right);
    }
  }
}

activity renderer::render(
    path& layer,
    const note_input& input,
    const render_time& time,
    const monitor& listen,
    part_audio& audio
) noexcept {
  const auto& [member, key, velocity, movements, glide] = input;
  const auto& [note, slot] = member;
  const auto* pad = note.drum;
  auto& timing = layer.timing[slot];
  const auto& part = layer.data.settings.values(note.scope);
  const auto& trigger = note.playing.trigger;
  // Start in the right part, crossfade held keys and let releases keep their last role.
  auto& selection = timing.selection;
  if (!pad && note.held(time.now)) {
    const bool selected = layer.held.includes(key_role(part.key_role()), trigger.key);
    if (selected != selection.target) {
      selection.move(time.now, note.start == time.now ? 0 : .024 * time.rate, selected);
    }
  }
  const auto triggered = layer.trigger(amplitude, member, &time);
  const auto& [settings, gate, local] = triggered;
  timing.beats = local.beats;
  timing.duration = settings.duration();

  // wait for the actual key-up. a scheduled key may still change and
  // a routed onset or hold can expose a release even after key-up.
  if (timing.attack == onset::pending && gate <= settings.wait() &&
      note.playing.gate <= time.now && !layer.amp.modulates(param::wait) &&
      !layer.amp.modulates(param::length)) {
    timing.attack = onset::missed;
  }

  const double duration = settings.duration() * .01;
  const auto& amp = timed_envelope(settings, duration, amplitude);
  const auto pitch = triggered.pitch(key);
  const auto origin = amp.gate() ? note.playing.gate : note.start;
  if (origin == indefinite) {
    return activity::waiting;
  }

  const double first_age = 1000. * (time.first - origin) / time.rate;
  const double age = 1000. * (time.now - origin) / time.rate;
  const double until = age + time.frames * 1000. / time.rate;
  const double end = envelope_end(amp, gate, layer.amp);
  timing.amp_closed = until >= end;
  if (first_age > end && first_age > end + tail_ms(layer.inserts_after_amp(), member)) {
    return activity::ended;
  }

  if (timing.attack == onset::missed) {
    return activity::controls;
  }

  const double zone = signal::zone(part, pad ? -1 : trigger.key, trigger.velocity);
  if (!zone || selection.ended(time.first) || !part.on() || !amp.on() ||
      (pad && !pad->settings.base.on()) || until <= amp.wait()) {
    return activity::waiting;
  }

  const auto early =
      layer.inserts_after_amp().empty() ? 1. : signal::amp_touch(velocity, amp.velocity_out());
  // Both shares move in dB so moving velocity across an insert preserves
  // the same dry level, including on very soft notes.
  audio.amp_touch.set(timing.amp_touch, early, time);
  audio.output_touch.set(timing.output_touch, velocity / early, time);

  const auto read = [&](const target& node) {
    return node.read(current, note.scope, note.controls, &local);
  };
  // a centred branch can stay mono. width alone cannot add a side signal.
  audio.stereo = timing.stereo || layer.stereo_inserts ||
                 std::ranges::any_of(layer.branch_positions, [&](const target* lane) {
                   return read(*lane).values.pan() != 0;
                 });
  audio.left.clear(time.frames);
  audio.copy_count = unsigned(layer.copies.size());
  for (auto& copy : audio.copies()) {
    copy.clear(time.frames);
  }
  if (audio.stereo) {
    audio.right.clear(time.frames);
  }

  // an fm driver stays connected through the entire control interval, even
  // when a host buffer starts after the source has stopped.
  auto active_taps = std::span(taps).first(first_age < end ? layer.taps : 0);
  using position = note_inserts::position;
  const auto process = [&](position side, unsigned frames) {
    if (audio.stereo && !timing.stereo) {
      // once widened the note stays stereo while the two tails can differ.
      for (auto& effect : layer.mix_inserts()) {
        effect.widen(slot);
      }
      for (auto& copy : layer.copies) {
        copy.widen(slot);
      }
      timing.stereo = true;
    }

    const bool before = side == position::before_amp;
    const auto chain = before ? layer.inserts_before_amp() : layer.inserts_after_amp();
    if (chain.empty()) {
      return false;
    }
    const auto inputs = std::span(lanes).first(before ? layer.inputs.count() : 0);
    const note_inserts block{
        audio, member, time.rate, pitch, frames, before, inputs, active_taps, layer.copies
    };
    return audio.stereo ? block.run(stereo, chain, listen, read)
                        : block.run(mono, chain, listen, read);
  };

  // stop source clocks on the same sample that closes the envelope.
  // the inserts after amp still render the entire block, including their tails.
  const auto frames_until = [&](double at) {
    if (at <= age) {
      return 0u;
    }
    const auto interval = unsigned(time.until - time.now);
    if (at >= age + interval * 1000. / time.rate) {
      return interval;
    }
    return unsigned(std::ceil((at - age) * time.rate * .001 - 1e-7));
  };
  const auto span = frames_until(end);
  const auto stop = std::min(span, time.frames);
  const auto skip = stop ? frames_until(amp.wait()) : 0u;
  const source_window window{skip, stop, span - stop};

  const bool listen_amp = listen.probe == layer.data.amp.id;
  bool capture = false;
  if (stop) {
    if (skip >= stop) {
      return activity::waiting;
    }

    const double elapsed = std::max(0., age + skip * 1000. / time.rate - amp.wait());
    const dsp::render_slice source_time{
        time.rate,
        signal::hz(pitch),
        elapsed,
        stop - skip,
        unsigned(time.now - time.first) + skip,
        unsigned(time.until - time.now) - stop,
        duration,
        time.bpm,
        time.now + skip,
        gate - amp.wait(),
        glide.empty() ? glide : glide.subspan(skip, stop - skip)
    };
    const bool raw = generate(layer, input, local, listen, source_time, skip, pitch, audio);
    const bool processed = process(position::before_amp, source_time.frames);

    capture = raw || processed;
    // both the source and its modulation outlet precede level and pan.
    audio.apply_envelope(
        amp,
        time,
        window,
        time.now - origin,
        gate,
        timing.next_amp,
        raw ? .72 : double(processed)
    );
    if (listen_amp && (!listen.outlet || listen.outlet == limits::input_tap)) {
      // like all pre-amp taps, the input still follows the note's envelope.
      std::copy_n(audio.left.dry.begin(), time.frames, audio.left.tap.begin());
      if (audio.stereo) {
        std::copy_n(audio.right.dry.begin(), time.frames, audio.right.tap.begin());
      }
      capture = true;
    }
  }

  // post-amp drivers run on the note clock, even during an effect tail.
  if (skip || stop < time.frames) {
    for (auto& tap : active_taps) {
      if (skip) {
        std::copy_backward(tap.begin(), tap.begin() + (stop - skip), tap.begin() + stop);
      }
      window.silence_outside(tap, time.frames);
    }
  }

  capture |= process(position::after_amp, time.frames);
  audio.capture = capture ? part_audio::probe::tap : part_audio::probe::none;

  // listen to the originating attack through its release, even after the clock advances.
  const bool repeat = listen.probe && listen.probe == note.playing.rule &&
                      (!listen.outlet || listen.outlet == note.repeat_step);
  if (repeat || layer.data.in_mix(listen.probe)) {
    audio.capture = part_audio::probe::part;
  }
  route_outputs(audio, layer, slot, time, listen.probe, read);
  timing.attack = onset::started;
  audio.level = signal::gain(amp.level() + (pad ? pad->settings.base.level() : 0)) * zone;
  // set width and gain after the last insert, including a ringing tail.
  if (part.stack() > 1) {
    audio.level /= part.stack();
  }
  audio.pan = triggered.pan(pad ? pad->settings.base.pan() : 0);
  return activity::sounding;
}
} // namespace knf::player
