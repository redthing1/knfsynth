#include "knf/player/mixer.hpp"
#include "knf/dsp/signal.hpp"

#include <utility>

namespace knf::player {

void stereo_mix::clear(unsigned frames) noexcept {
  dry.clear(frames);
  send.clear(frames);
}

void mixer::reset(std::span<insert> bus) noexcept {
  full.echo.reset();
  isolated.echo.reset();
  for (auto& effect : bus) {
    for (unsigned ch = 0; ch < effect.processor.size(); ++ch) {
      effect.processor.reset(ch);
    }
  }

  selected = audition.solo;
  solo_gain = selected ? 1 : 0;
  probe_gain = pressed ? 1 : 0;
  volume = peak = 0;
}

void mixer::solo(node_id id, std::span<insert> bus) noexcept {
  if (id == audition.solo) {
    return;
  }
  audition.solo = id;

  if (id && id != selected) {
    selected = id;
    isolated.echo.reset();
    for (auto& effect : bus) {
      effect.processor.reset(2);
      effect.processor.reset(3);
    }
  }

  if (!volume) {
    selected = id;
    solo_gain = id ? 1 : 0;
  }
}

void mixer::listen(node_id id, bool upper, bool immediate) noexcept {
  pressed = id != 0;
  if (pressed || immediate) {
    audition.probe = id;
    audition.upper = upper;
  }
  if (immediate || !volume) {
    probe_gain = pressed ? 1 : 0;
  }
}

void mixer::begin(unsigned frames) noexcept {
  full.clear(frames);
  if (selected) {
    isolated.clear(frames);
  }
  if (audition.probe || probe_gain > 0) {
    tap.clear(frames);
  }
}

void mixer::sum(
    const part& layer, const part_audio& audio, const voice_fade& fade, render_time time
) noexcept {
  const double left = signal::sine((100 - audio.pan) * .00125);
  const double right = signal::sine((100 + audio.pan) * .00125);
  const bool include = selected && (selected == layer.pad || selected == layer.settings.id);

  const auto accumulate = [&](unsigned i, double gain) {
    const double dry = audio.dry[i] * gain;
    const double wet = dry * audio.send_gain + audio.send[i] * gain;
    full.dry.add(i, dry, left, right);
    full.send.add(i, wet, left, right);
    return std::pair{dry, wet};
  };

  // keep the ordinary stereo sum free of per-sample monitoring and fade branches.
  if (fade.start == indefinite && !include && audio.capture == part_audio::probe::none) {
    for (unsigned i = 0; i < time.frames; ++i) {
      accumulate(i, audio.level);
    }
    return;
  }

  for (unsigned i = 0; i < time.frames; ++i) {
    const double gain = audio.level * fade.level(time.now + i);
    const auto [dry, wet] = accumulate(i, gain);
    if (include) {
      isolated.dry.add(i, dry, left, right);
      isolated.send.add(i, wet, left, right);
    }
    if (audio.capture != part_audio::probe::none) {
      const double probe = audio.capture == part_audio::probe::send ? wet : audio.tap[i] * gain;
      tap.add(i, probe, left, right);
    }
  }
}

void mixer::process_bus(
    std::span<insert> bus, const shared_controls& controls, const target& delay, unsigned frames
) noexcept {
  const auto& listening = audition.solo ? isolated : full;
  auto capture = [&](const dsp::stereo& audio) {
    std::copy_n(audio.left.begin(), frames, tap.left.begin());
    std::copy_n(audio.right.begin(), frames, tap.right.begin());
  };

  for (auto& effect : bus) {
    const auto model = effect.controls.read(current, controls);
    auto process = [&](dsp::stereo& block, unsigned offset) {
      effect.processor.process(offset, model, 60, rate, {block.left.data(), frames});
      effect.processor.process(offset + 1, model, 60, rate, {block.right.data(), frames});
    };
    process(full.dry, 0);
    if (selected) {
      process(isolated.dry, 2);
    }
    if (audition.probe == effect.controls.spec().id) {
      capture(listening.dry);
    }
  }

  const auto& echo = delay.read(current, controls).values;
  full.echo.process(echo, rate, frames, full.send, full.wet);
  if (selected) {
    isolated.echo.process(echo, rate, frames, isolated.send, isolated.wet);
  }
  if (audition.probe == ids::echo) {
    capture(listening.wet);
  }
}

void mixer::finish(
    std::span<insert> bus,
    const shared_controls& controls,
    const target& delay,
    const target& main,
    std::span<float> left,
    std::span<float> right
) noexcept {
  const auto frames = unsigned(left.size());
  process_bus(bus, controls, delay, frames);
  const auto& output = main.read(current, controls).values;
  const double target = signal::gain(output.level());
  // preroll silence must not change the attack of the first note.
  if (!volume) {
    volume = target;
  }
  const double width = output.stereo() * .005;
  const double fade = 250 / rate;

  for (unsigned i = 0; i < frames; ++i) {
    double l = double(full.dry.left[i]) + full.wet.left[i];
    double r = double(full.dry.right[i]) + full.wet.right[i];

    if (selected) {
      solo_gain = signal::unit(solo_gain + (audition.solo ? fade : -fade));
      l += (double(isolated.dry.left[i]) + isolated.wet.left[i] - l) * solo_gain;
      r += (double(isolated.dry.right[i]) + isolated.wet.right[i] - r) * solo_gain;
    }
    if (audition.probe || probe_gain > 0) {
      probe_gain = signal::unit(probe_gain + (pressed ? fade : -fade));
      l += (tap.left[i] - l) * probe_gain;
      r += (tap.right[i] - r) * probe_gain;
    }

    const double mid = .5 * (l + r);
    const double side = (l - r) * width;
    volume += .008 * (target - volume);
    const double x = signal::protect(volume * (mid + side));
    const double y = signal::protect(volume * (mid - side));
    left[i] = std::isfinite(x) ? float(x) : 0;
    right[i] = std::isfinite(y) ? float(y) : 0;
    peak = std::max({peak, std::abs(x), std::abs(y)});
  }

  if (!pressed && !probe_gain) {
    audition.probe = 0;
  }
  if (!audition.solo && !solo_gain) {
    selected = 0;
  }
}
} // namespace knf::player
