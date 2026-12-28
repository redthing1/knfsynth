#include "knf/player/mixer.hpp"
#include "knf/dsp/signal.hpp"

#include <cmath>
#include <utility>

namespace knf::player {

void stereo_mix::clear(unsigned frames, unsigned count) noexcept {
  dry.clear(frames);
  send.clear(frames);
  for (unsigned i = 0; i < count; ++i) {
    inputs[i].clear(frames);
  }
}

void mixer::reset(std::span<insert> bus) noexcept {
  full.echo.reset();
  isolated.echo.reset();
  for (auto& effect : bus) {
    for (unsigned slot = 0; slot < effect.processor.size(); ++slot) {
      effect.reset(slot);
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
      effect.reset(1);
    }
  }

  if (!volume) {
    selected = id;
    solo_gain = id ? 1 : 0;
  }
}

void mixer::listen(node_id id, unsigned outlet, bool immediate) noexcept {
  pressed = id != 0;
  if (pressed || immediate) {
    audition.probe = id;
    audition.outlet = outlet;
  }
  if (immediate || !volume) {
    probe_gain = pressed ? 1 : 0;
  }
}

void mixer::begin(unsigned frames, unsigned groups) noexcept {
  // slot zero of a group mixer carries every unassigned part.
  input_count = groups ? groups + 1 : 0;
  full.clear(frames, input_count);
  if (selected) {
    isolated.clear(frames, input_count);
  }
  if (audition.probe || probe_gain > 0) {
    tap.clear(frames);
  }
}

void mixer::sum(
    path& layer, const part_audio& audio, const voice& note, render_time time
) noexcept {
  const auto& fade = note.fade;
  auto& routing = layer.timing[note.slot].routing;
  const double step = 1 / (rate * .004);

  const bool settled = input_count && !routing.weight;
  const auto add =
      [&](stereo_mix& mix, unsigned i, dsp::sample_pair dry, dsp::sample_pair wet) {
        mix.dry.add(i, dry);
        mix.send.add(i, wet);
        if (settled) {
          mix.inputs[layer.destination].add(i, dry);
        }
      };

  // leave the old return processing its own decay. route only the fraction
  // of this held note that has yet to move to the new group.
  const auto redirect = [&](stereo_mix& mix, unsigned i, dsp::sample_pair dry) {
    const double from = std::max(0., routing.weight - i * step);
    mix.inputs[routing.previous].add(i, {dry.left * from, dry.right * from});
    mix.inputs[layer.destination].add(i, {dry.left * (1 - from), dry.right * (1 - from)});
  };

  const double left = signal::sine((100 - audio.pan) * .00125);
  const double right = signal::sine((100 + audio.pan) * .00125);
  const bool include =
      selected && (selected == layer.data.pad || selected == layer.data.settings.id);

  audio.with_layout([&]<bool stereo>() {
    const auto width = 1 - std::abs(audio.pan) * .01;
    const auto position = [&](double a, double b) -> dsp::sample_pair {
      if constexpr (stereo) {
        // narrow towards mono at either edge so a hard pan carries both sides.
        const double mid = (a + b) * .5;
        const double side = (a - b) * .5 * width;
        return {(mid + side) * left, (mid - side) * right};
      }
      return {a * left, a * right};
    };

    const auto& other = stereo ? audio.right : audio.left;
    const auto accumulate = [&](unsigned i, double gain) {
      const double a = audio.left.dry[i] * gain;
      const double b = other.dry[i] * gain;
      const auto dry = position(a, b);
      const auto wet = position(
          a * audio.send_gain + audio.left.send[i] * gain,
          b * audio.send_gain + other.send[i] * gain
      );
      add(full, i, dry, wet);
      return std::pair{dry, wet};
    };

    // keep the ordinary stereo sum free of per-sample monitoring and fade branches.
    if (fade.start == indefinite && !include && !routing.weight &&
        audio.capture == part_audio::probe::none) {
      for (unsigned i = 0; i < time.frames; ++i) {
        accumulate(i, audio.level);
      }
      return;
    }

    for (unsigned i = 0; i < time.frames; ++i) {
      const double gain = audio.level * fade.level(time.now + i);
      const auto [dry, wet] = accumulate(i, gain);
      if (include) {
        add(isolated, i, dry, wet);
      }
      if (routing.weight) {
        redirect(full, i, dry);
        if (include) {
          redirect(isolated, i, dry);
        }
      }
      if (audio.capture == part_audio::probe::tap) {
        tap.add(i, position(audio.left.tap[i] * gain, other.tap[i] * gain));
      } else if (audio.capture == part_audio::probe::send) {
        tap.add(i, wet);
      }
    }
  });
  if (routing.weight) {
    routing.weight = std::max(0., routing.weight - time.frames * step);
  }
}

void mixer::process_bus(
    std::span<insert> bus,
    const shared_controls& controls,
    const target& delay,
    double bpm,
    unsigned frames
) noexcept {
  auto process = [&](stereo_mix& mix, unsigned slot, const monitor& listen) {
    std::array<insert_renderer<2>::signal, limits::bus> inputs;
    for (unsigned i = 0; i < input_count; ++i) {
      inputs[i] = {&mix.inputs[i].left, &mix.inputs[i].right};
    }
    const insert_renderer<2>::block block{
        {&mix.dry.left, &mix.dry.right},
        {&tap.left, &tap.right},
        slot,
        frames,
        rate,
        60,
        stroke::shared,
        {inputs.data(), input_count}
    };
    inserts.process(bus, block, listen, [&](const target& node) {
      return node.read(current, controls);
    });
  };
  process(full, 0, audition.solo ? monitor{} : audition);
  if (selected) {
    process(isolated, 1, audition.solo ? audition : monitor{});
  }

  const auto& echo = delay.read(current, controls).values;
  full.echo.process(echo, rate, bpm, frames, full.send, full.wet);
  if (selected) {
    isolated.echo.process(echo, rate, bpm, frames, isolated.send, isolated.wet);
  }
  if (audition.probe == ids::echo) {
    const auto& wet = audition.solo ? isolated.wet : full.wet;
    std::copy_n(wet.left.begin(), frames, tap.left.begin());
    std::copy_n(wet.right.begin(), frames, tap.right.begin());
  }
}

void mixer::finish(
    std::span<insert> bus,
    const shared_controls& controls,
    const target& delay,
    const target& main,
    double bpm,
    std::span<float> left,
    std::span<float> right
) noexcept {
  const auto frames = unsigned(left.size());
  process_bus(bus, controls, delay, bpm, frames);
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
      l = std::lerp(l, double(isolated.dry.left[i]) + isolated.wet.left[i], solo_gain);
      r = std::lerp(r, double(isolated.dry.right[i]) + isolated.wet.right[i], solo_gain);
    }
    if (audition.probe || probe_gain > 0) {
      probe_gain = signal::unit(probe_gain + (pressed ? fade : -fade));
      l = std::lerp(l, double(tap.left[i]), probe_gain);
      r = std::lerp(r, double(tap.right[i]), probe_gain);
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
