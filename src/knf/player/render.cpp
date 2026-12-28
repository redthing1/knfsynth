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
  for (const auto& effect : path.inserts) {
    const auto& spec = effect.controls.spec();
    if (spec.kind() == module_kind::body) {
      const auto& model = spec.values(note.scope);
      if (model.on()) {
        // decay can be modulated separately for every note. use the tuning that is ringing.
        const auto decay = effect.processor.ringing_decay(note.slot);
        length = std::max(length, decay > 0 ? decay : model.decay());
      }
    }
  }
  return length;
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
    const envelope_time& local,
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
    node.voices.render(note.slot, model, slice, node.receives ? &links[i] : nullptr, buffer);
    node.voices.mix(note.slot, model, slice, buffer, audio.dry, audio.send);
    if (node.feeds >= 0) {
      links[node.feeds].add(buffer, model.values, slice);
    }

    if (listen.probe == node.controls.spec().id && model.values.on()) {
      const bool split = model.kind() == module_kind::wave || model.kind() == module_kind::bank;
      const auto& signal = listen.upper && split ? buffer.upper : buffer.audio;
      std::copy_n(signal.begin(), slice.frames, audio.tap.begin());
      capture = true;
    }
  }
  return capture;
}

void part_audio::apply_envelope(
    const control_values& amp,
    render_time time,
    unsigned skip,
    double age,
    double gate,
    bool tapped
) noexcept {
  const signal::envelope env(amp, gate);
  const double last = age + (time.frames - 1) * 1000. / time.rate;

  // shift backwards so a delayed onset consumes no samples before its first frame.
  env.segment(age, last, [&](const auto& curve) {
    for (unsigned end = time.frames; end > skip; --end) {
      const unsigned i = end - 1;
      const double level = curve(age + i * 1000. / time.rate);
      dry[i] = float(dry[i - skip] * level);
      send[i] = float(send[i - skip] * level);
      if (tapped) {
        tap[i] = float(tap[i - skip] * level * .72);
      }
    }
  });

  if (skip) {
    std::fill_n(dry.begin(), skip, 0);
    std::fill_n(send.begin(), skip, 0);
    std::fill_n(tap.begin(), skip, 0);
  }
}

activity renderer::render(
    path& layer,
    const note_input& input,
    render_time time,
    const monitor& listen,
    part_audio& audio
) noexcept {
  const auto& [note, pitch, velocity] = input;
  const auto* pad = note.drum;
  auto& timing = layer.timing[note.slot];
  const auto [settings, gate, local] = layer.trigger(amplitude, note);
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

  std::fill_n(audio.dry.begin(), time.frames, 0);
  std::fill_n(audio.send.begin(), time.frames, 0);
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
        duration
    };
    capture = generate(layer, note, local, listen, source_time, audio);
    audio.apply_envelope(amp, time, skip, age, gate, capture);
  }

  timing.attack = onset::started;
  for (auto& effect : layer.inserts) {
    const auto model = effect.controls.read(current, note.scope, note.controls, &local);
    effect.processor.process(
        note.slot, model, pitch, time.rate, {audio.dry.data(), time.frames}
    );
    if (listen.probe == effect.controls.spec().id) {
      std::copy_n(audio.dry.begin(), time.frames, audio.tap.begin());
      capture = true;
    }
  }

  audio.level =
      signal::gain(amp.level() + (pad ? pad->settings.base.level() : 0)) * velocity * zone;
  audio.pan = std::clamp(amp.pan() + (pad ? pad->settings.base.pan() : 0), -100., 100.);
  audio.send_gain = amp.send() * .01;
  audio.capture = capture ? part_audio::probe::tap : part_audio::probe::none;
  if (listen.probe == layer.data.amp.id) {
    audio.capture = part_audio::probe::send;
  }
  return activity::sounding;
}
} // namespace knf::player
