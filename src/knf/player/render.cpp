#include "knf/player/render.hpp"
#include "knf/dsp/signal.hpp"

namespace knf::player {
namespace {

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
    dsp::render_slice slice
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
    node.voices.mix(note.slot, model, slice, buffer, dry, send);
    if (node.feeds >= 0) {
      links[node.feeds].add(buffer, model.values, slice);
    }

    if (listen.probe == node.controls.spec().id && model.values.on()) {
      const bool split = model.kind() == module_kind::wave || model.kind() == module_kind::bank;
      const auto& signal = listen.upper && split ? buffer.upper : buffer.audio;
      std::copy_n(signal.begin(), slice.frames, tap.begin());
      capture = true;
    }
  }
  return capture;
}

void renderer::apply_envelope(
    const control_values& amp,
    render_time time,
    unsigned skip,
    double age,
    double gate,
    bool capture
) noexcept {
  const signal::envelope env(amp, gate);
  const auto apply = [&](unsigned i, double level) {
    dry[i] = float(dry[i - skip] * level);
    send[i] = float(send[i - skip] * level);
    if (capture) {
      tap[i] = float(tap[i - skip] * level * .72);
    }
  };

  const double last = age + (time.frames - 1) * 1000. / time.rate;
  if (env.sustaining(age, last)) {
    const double level = env(age);
    for (unsigned i = 0; i < time.frames; ++i) {
      apply(i, level);
    }
    return;
  }

  // shift backwards so a delayed onset consumes no samples before its first frame.
  for (unsigned end = time.frames; end > skip; --end) {
    const unsigned i = end - 1;
    apply(i, env(age + i * 1000. / time.rate));
  }
  if (skip) {
    std::fill_n(dry.begin(), skip, 0);
    std::fill_n(send.begin(), skip, 0);
    std::fill_n(tap.begin(), skip, 0);
  }
}

activity renderer::render(
    path& layer,
    const voice& note,
    const pad* pad,
    double pitch,
    double velocity,
    render_time time,
    mixer& mix
) noexcept {
  const auto [amp, gate, local] = layer.amp.trigger(amplitude, note.scope, note.controls);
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

  const auto& part = layer.data.settings.values(note.scope);
  const auto& trigger = note.playing.trigger;
  const double zone = signal::zone(part, pad ? -1 : trigger.key, trigger.velocity);
  if (!zone || !part.on() || !amp.on() || (pad && !pad->settings.base.on()) ||
      age + time.frames * 1000. / time.rate <= amp.wait()) {
    return activity::waiting;
  }

  const auto& listen = mix.listening();
  std::fill_n(dry.begin(), time.frames, 0);
  std::fill_n(send.begin(), time.frames, 0);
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
        unsigned(time.until - time.now) - time.frames
    };
    capture = generate(layer, note, local, listen, source_time);
    apply_envelope(amp, time, skip, age, gate, capture);
  }

  for (auto& effect : layer.inserts) {
    const auto model = effect.controls.read(current, note.scope, note.controls, &local);
    effect.processor.process(note.slot, model, pitch, time.rate, {dry.data(), time.frames});
    if (listen.probe == effect.controls.spec().id) {
      std::copy_n(dry.begin(), time.frames, tap.begin());
      capture = true;
    }
  }

  const double level =
      signal::gain(amp.level() + (pad ? pad->settings.base.level() : 0)) * velocity * zone;
  const double pan = std::clamp(amp.pan() + (pad ? pad->settings.base.pan() : 0), -100., 100.);
  const bool send_only = listen.probe == layer.data.amp.id;
  mix.sum(layer.data, pan, time.frames, [&](unsigned i) {
    const double gain = level * note.fade.level(time.now + i);
    const double sample = dry[i] * gain;
    const double wet = sample * (amp.send() * .01) + send[i] * gain;
    const double probe = send_only ? wet : capture ? tap[i] * gain : 0;
    return contribution{sample, wet, probe};
  });
  return activity::sounding;
}
} // namespace knf::player
