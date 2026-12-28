#include "knf/player/render.hpp"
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

double tail_ms(const path& path, const voice& note) noexcept {
  double length = 18;
  double release = 0;
  for (const auto& effect : path.inserts) {
    const auto& spec = effect.controls.spec();
    if (spec.kind() == module_kind::sweep && spec.values(note.scope).on()) {
      // a self-oscillating filter can excite the next one until it settles.
      release += dsp::sweep_state::tail_ms;
    } else if (spec.kind() == module_kind::body) {
      const auto& model = spec.values(note.scope);
      if (model.on()) {
        // decay can be modulated separately for every note. use the tuning that is ringing.
        const auto decay = effect.processor.ringing_decay(note.slot);
        length = std::max(length, decay > 0 ? decay : model.decay());
      }
    }
  }
  return length + release;
}

void route_outputs(
    part_audio& audio,
    const path& layer,
    part_timing& timing,
    const render_time& time,
    node_id probe,
    auto read
) noexcept {
  audio.count = 0;
  if (!layer.outputs) {
    return;
  }

  std::array<double, limits::bus> levels{};
  levels[layer.destination] = 1;
  unsigned tapped = 0;
  for (const auto& send : layer.sends) {
    if (send.controls.spec().id == probe) {
      tapped = send.destination;
    }
    const auto& settings = read(send.controls).values;
    if (settings.on()) {
      levels[send.destination] = settings.level() * .01;
    }
  }

  // a new strike starts at its intended balance. held notes slew from
  // the actual level reached, including through a move followed by undo.
  audio.slew = 1 / (.004 * time.rate);
  for (unsigned i = 0; i < layer.outputs; ++i) {
    auto& previous = timing.levels[i];
    const double from = timing.attack == onset::started ? previous : levels[i];
    if (from || levels[i]) {
      const group_level output{i, from, levels[i]};
      audio.outputs[audio.count++] = output;
      if (tapped && tapped == i) {
        audio.capture = part_audio::probe::group;
        audio.tapped = output;
      }
      previous = output.gain(audio.slew * time.frames);
    } else {
      previous = 0;
    }
  }
}

double envelope_end(const control_values& amp, double gate) noexcept {
  const double decay = amp.wait() + amp.a() + amp.d();
  if (!amp.s() && decay <= gate) {
    return decay;
  }
  return gate + amp.r();
}

} // namespace

bool renderer::generate(
    path& layer,
    const voice& note,
    const part_clock& local,
    const monitor& listen,
    dsp::render_slice slice,
    part_audio& audio
) noexcept {
  auto& sources = layer.sources;
  for (unsigned i = 0; i < sources.size(); ++i) {
    if (sources[i].receives) {
      links[i].clear(slice.frames);
    }
  }

  bool capture = false;
  for (unsigned i = 0; i < sources.size(); ++i) {
    auto& node = sources[i];
    const auto model = node.controls.read(current, note.scope, note.controls, &local);
    const bool tapped = listen.probe == node.controls.spec().id && model.values.on();
    const auto outlet = tapped ? listen.outlet : 0;
    const auto* input = node.receives ? &links[i] : nullptr;
    node.voices.render(note.slot, model, slice, input, buffer, note.scope, outlet);
    if (buffer.stereo && !audio.stereo) {
      audio.right.duplicate(audio.left, slice.frames, capture);
      audio.stereo = true;
    }
    auto* right = audio.stereo ? &audio.right : nullptr;
    node.voices.mix(note.slot, model, slice, buffer, audio.left, right);
    if (node.feeds >= 0) {
      links[node.feeds].add(buffer, model.values, slice);
    }

    if (tapped) {
      audio.left.listen(buffer, slice.frames, 1);
      if (right) {
        right->listen(buffer, slice.frames, -1);
      }
      capture = true;
    }
  }
  return capture;
}

void part_audio::apply_envelope(
    const control_values& amp,
    const render_time& time,
    unsigned skip,
    double age,
    double gate,
    bool tapped
) noexcept {
  const signal::envelope env(amp, gate);
  const double last = age + (time.frames - 1) * 1000. / time.rate;

  // shift backwards so a delayed onset consumes no samples before its first frame.
  const auto apply = [skip, tapped](dsp::source_mix& channel, unsigned i, double level) {
    channel.dry[i] = float(channel.dry[i - skip] * level);
    channel.send[i] = float(channel.send[i - skip] * level);
    if (tapped) {
      channel.tap[i] = float(channel.tap[i - skip] * level * .72);
    }
  };
  with_layout([&]<bool wide>() {
    env.segment(age, last, [&](const auto& curve) {
      for (unsigned end = time.frames; end > skip; --end) {
        const unsigned i = end - 1;
        const double level = curve(age + i * 1000. / time.rate);
        apply(left, i, level);
        if constexpr (wide) {
          apply(right, i, level);
        }
      }
    });
  });

  if (skip) {
    const auto silence = [skip](dsp::source_mix& channel) {
      channel.clear(skip);
      std::fill_n(channel.tap.begin(), skip, 0);
    };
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
  const auto& [note, pitch, velocity] = input;
  const auto* pad = note.drum;
  auto& timing = layer.timing[note.slot];
  const auto [settings, gate, local] = layer.trigger(amplitude, note, &time);
  timing.beats = local.beats;
  timing.duration = settings.duration();

  // wait for the actual key-up. a scheduled key may still change and
  // a routed onset or hold can expose a release even after key-up.
  if (timing.attack == onset::pending && gate <= settings.wait() &&
      note.playing.gate <= time.now && !layer.amp.moves_gate()) {
    timing.attack = onset::missed;
  }

  const double duration = settings.duration() * .01;
  const auto& amp = timed_envelope(settings, duration, amplitude);
  const auto origin = amp.gate() ? note.playing.gate : note.start;
  if (origin == indefinite) {
    return activity::waiting;
  }

  const double first_age = 1000. * (time.first - origin) / time.rate;
  const double age = 1000. * (time.now - origin) / time.rate;
  const double end = envelope_end(amp, gate);
  if (first_age > end && first_age > end + tail_ms(layer, note)) {
    return activity::ended;
  }

  if (timing.attack == onset::missed) {
    return activity::controls;
  }

  const auto& part = layer.data.settings.values(note.scope);
  const auto& trigger = note.playing.trigger;
  const double zone = signal::zone(part, pad ? -1 : trigger.key, trigger.velocity);
  if (!zone || !part.on() || !amp.on() || (pad && !pad->settings.base.on()) ||
      age + time.frames * 1000. / time.rate <= amp.wait()) {
    return activity::waiting;
  }

  audio.stereo = timing.stereo;
  audio.left.clear(time.frames);
  if (audio.stereo) {
    audio.right.clear(time.frames);
  }
  bool capture = false;
  if (first_age <= end) {
    const auto skip =
        unsigned(std::max(0., std::ceil((amp.wait() - age) * time.rate * .001 - 1e-7)));
    if (skip >= time.frames) {
      return activity::waiting;
    }

    const double elapsed = std::max(0., age + skip * 1000. / time.rate - amp.wait());
    const dsp::render_slice source_time{
        time.rate,
        signal::hz(pitch),
        elapsed,
        time.frames - skip,
        unsigned(time.now - time.first) + skip,
        unsigned(time.until - time.now) - time.frames,
        duration,
        time.bpm
    };
    capture = generate(layer, note, local, listen, source_time, audio);
    audio.apply_envelope(amp, time, skip, age, gate, capture);
  }

  const auto read = [&](const target& node) {
    return node.read(current, note.scope, note.controls, &local);
  };
  if (audio.stereo) {
    // a note stays stereo while its two filter and resonance tails can differ.
    if (!timing.stereo) {
      for (auto& effect : layer.inserts) {
        effect.processor.widen(note.slot);
      }
      timing.stereo = true;
    }
    const insert_renderer<2>::block block{
        {&audio.left.dry, &audio.right.dry},
        {&audio.left.tap, &audio.right.tap},
        note.slot,
        time.frames,
        time.rate,
        pitch,
        note.scope
    };
    capture |= stereo.process(layer.inserts, block, listen, read);
  } else {
    const insert_renderer<1>::block block{
        {&audio.left.dry},
        {&audio.left.tap},
        note.slot,
        time.frames,
        time.rate,
        pitch,
        note.scope
    };
    capture |= mono.process(layer.inserts, block, listen, read);
  }

  audio.capture = capture ? part_audio::probe::tap : part_audio::probe::none;
  route_outputs(audio, layer, timing, time, listen.probe, read);
  timing.attack = onset::started;
  audio.level =
      signal::gain(amp.level() + (pad ? pad->settings.base.level() : 0)) * velocity * zone;
  audio.pan = std::clamp(amp.pan() + (pad ? pad->settings.base.pan() : 0), -100., 100.);
  audio.send_gain = amp.send() * .01;
  if (listen.probe == layer.data.amp.id) {
    audio.capture = part_audio::probe::send;
  }
  return activity::sounding;
}
} // namespace knf::player
