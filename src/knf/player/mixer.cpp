#include "knf/player/mixer.hpp"
#include "knf/dsp/signal.hpp"
#include "knf/math/spectrum.hpp"

#include <algorithm>
#include <bit>
#include <cmath>
#include <utility>

namespace knf::player {
namespace {

// meter the actual contribution, after note fades and send smoothing.
// several voices can reach the same wire between two editor frames.
void include_peak(double& peak, dsp::sample_pair sample) noexcept {
  peak = std::max({peak, std::abs(sample.left), std::abs(sample.right)});
}

// each part has at most one post-insert send to a given input. a muted
// route remains in the output list until its level ramp reaches zero.
const group_level* part_send(
    node_id id, std::span<const feed> sends, std::span<const group_level> outputs
) noexcept {
  for (const auto& send : sends) {
    if (send.controls.spec().id == id) {
      const auto level = std::ranges::find(outputs, send.destination, &group_level::slot);
      return level != outputs.end() ? &*level : nullptr;
    }
  }
  return nullptr;
}

} // namespace

void voice_sum::begin(unsigned frames, unsigned stolen, double rate) noexcept {
  clear(frames);
  dsp::sample_pair ended{};
  for (auto bits = stolen; bits; bits &= bits - 1) {
    const auto& point = last[std::countr_zero(bits)];
    ended.left += point.left;
    ended.right += point.right;
  }
  last.fill({});
  if (ended.left || ended.right) {
    const auto gain = signal::smoothstep(remaining);
    release = {ended.left + gain * release.left, ended.right + gain * release.right};
    remaining = 1;
  }
  for (unsigned i = 0; i < frames && remaining > 0; ++i) {
    const auto gain = signal::smoothstep(remaining);
    left[i] = release.left * gain;
    right[i] = release.right * gain;
    remaining = std::max(0., remaining - 500 / rate);
  }
  previous = {left[frames - 1], right[frames - 1]};
}

bool stereo_mix::begin(unsigned frames, unsigned count, unsigned stolen, double rate) noexcept {
  const bool joining = dry.remaining || inputs[0].remaining || stolen;
  dry.begin(frames, stolen, rate);
  for (unsigned i = 0; i < count; ++i) {
    inputs[i].begin(frames, stolen, rate);
  }
  // A cut send can have a different tail from its dry signal.
  return count && !joining;
}

void stereo_mix::remember(unsigned index, unsigned end, unsigned count, bool direct) noexcept {
  dry.remember(index, end, dry);
  for (unsigned i = 0; i < count; ++i) {
    inputs[i].remember(index, end, direct && !i ? dry : inputs[i]);
  }
}

void mixer::handover::start() noexcept {
  from = last;
  position = 0;
}

void mixer::handover::apply(dsp::stereo& audio, unsigned frames, double rate) noexcept {
  if (!frames) {
    return;
  }
  // join at the last sample for two milliseconds. listening never needs
  // another copy of a voice or a detour through the full mix.
  for (unsigned i = 0; i < frames && position < 1; ++i) {
    const auto gain = signal::smoothstep(position);
    audio.left[i] = std::lerp(from.left, audio.left[i], gain);
    audio.right[i] = std::lerp(from.right, audio.right[i], gain);
    position += 500 / rate;
  }
  last = {audio.left[frames - 1], audio.right[frames - 1]};
}

mixer::mixer(double rate) : rate(rate), observed(spectrum::frames(rate)) {}

void mixer::reset(std::span<insert> bus) noexcept {
  full = {};
  isolated = {};
  tap = {};
  observed.clear();
  for (auto& effect : bus) {
    for (unsigned slot = 0; slot < effect.processor.size(); ++slot) {
      effect.reset(slot);
    }
  }

  selected = audition.solo;
  solo_gain = selected ? 1 : 0;
  probe_gain = pressed ? 1 : 0;
  tap_change = {};
  cursor.reset();
  solo_change = {};
  heard = 0;
  volume = peak = 0;
}

void mixer::move_inputs(std::span<const unsigned> destinations) noexcept {
  // Keep a fading send with its return through a live reorder. A new
  // group starts silent, even if its index used to belong to another.
  const auto move = [destinations](stereo_mix& mix) {
    const auto previous = mix.inputs;
    mix.inputs = {};
    mix.inputs[0] = destinations.empty() ? mix.dry : previous[0];
    for (unsigned i = 1; i < destinations.size(); ++i) {
      if (destinations[i]) {
        mix.inputs[destinations[i]] = previous[i];
      }
    }
  };
  move(full);
  if (selected) {
    move(isolated);
  }
}

void mixer::solo(node_id id, std::span<insert> bus) noexcept {
  if (id == audition.solo) {
    return;
  }
  audition.solo = id;
  heard = 0;

  if (id && id != selected) {
    isolated = {};
    if (solo_gain > 0) {
      solo_change.start();
    }
    selected = id;
    for (auto& effect : bus) {
      effect.reset(1);
    }
  }

  if (!volume) {
    selected = id;
    solo_gain = id ? 1 : 0;
  }
}

void mixer::listen(
    const module_spec* point,
    unsigned outlet,
    bool immediate,
    double hz,
    contact_selection strike
) noexcept {
  heard = 0;
  audition.strike = strike;
  pressed = point != nullptr;
  if (pressed || immediate) {
    const node_id id = point ? point->id : 0;
    // oscillators own their preview transitions. a partial bank blends
    // complementary bands internally but individual partials can jump.
    const auto changes_tap = [&] {
      if (!point || audition.outlet == outlet) {
        return false;
      }
      if (is_oscillator(point->kind())) {
        // the probe glides between peaks. only join at its boundaries.
        return (audition.outlet >= source_taps::peak) != (outlet >= source_taps::peak);
      }
      const auto band = dsp::source_voices::band_outlet;
      return !band(point->kind(), audition.outlet) || !band(point->kind(), outlet);
    };
    const bool narrow = pressed && std::isfinite(hz) && hz > 0;
    const bool change = audition.probe != id || changes_tap() || narrow != cursor.active();
    if (change) {
      tap = {};
    }
    if (immediate) {
      tap_change = {};
    } else if (probe_gain > 0 && change) {
      tap_change.start();
    }
    if (narrow) {
      cursor.tune(hz, rate, change || immediate);
    } else {
      cursor = {};
    }
    audition.probe = id;
    audition.outlet = outlet;
  }
  if (immediate || !volume) {
    probe_gain = pressed ? 1 : 0;
  }
}

void mixer::begin(unsigned frames, unsigned inputs, unsigned stolen) noexcept {
  audition.observed = observed.range().first ? &observed : nullptr;
  if (audition.observed) {
    observed.begin(frames);
  }

  input_count = inputs;
  direct_is_dry = full.begin(frames, inputs, stolen, rate);
  if (selected) {
    direct_is_dry = isolated.begin(frames, inputs, stolen, rate) && direct_is_dry;
  }
  if (audition.probe || probe_gain > 0) {
    tap.begin(frames, stolen, rate);
  }
}

std::span<const group_level> mixer::prepare_outputs(
    const part_audio& audio, unsigned frames
) noexcept {
  const auto outputs = std::span(audio.outputs).first(audio.count);
  if (!direct_is_dry) {
    return outputs;
  }

  // outputs arrive in slot order. even a fading route needs its own sum.
  if (!outputs.empty()) {
    const auto& first = outputs.front();
    if (first.slot == 0 && first.from == 1 && first.to == 1) {
      return outputs.subspan(1);
    }
  }

  const auto separate = [frames](stereo_mix& mix) {
    auto& direct = mix.inputs[0];
    std::copy_n(mix.dry.left.begin(), frames, direct.left.begin());
    std::copy_n(mix.dry.right.begin(), frames, direct.right.begin());
  };
  separate(full);
  if (selected) {
    separate(isolated);
  }
  direct_is_dry = false;
  return outputs;
}

double mixer::sum(
    path& layer,
    const part_audio& audio,
    part_voice member,
    unsigned index,
    const render_time& time
) noexcept {
  const auto& fade = member.note.fade;
  auto& timing = layer.timing[member.slot];
  const auto& selection = timing.selection;
  const auto [level, left, right, width] = timing.mix.move(
      audio.level,
      signal::pan(audio.pan),
      time.frames,
      unsigned(time.until - time.now) - time.frames
  );
  const auto level_at = [&](unsigned i) {
    const auto sample = time.now + i;
    return level(i) * audio.output_touch(i) * fade.level(sample) * selection.level(sample);
  };

  const auto outputs = prepare_outputs(audio, time.frames);
  const auto sent = [&](const group_level& output, unsigned i, dsp::sample_pair dry) {
    const double level = output.gain(i * audio.slew);
    return dsp::sample_pair{dry.left * level, dry.right * level};
  };
  const auto add = [&](stereo_mix& mix, unsigned i, dsp::sample_pair dry) {
    mix.dry.add(i, dry);
    for (const auto& output : outputs) {
      const auto value = sent(output, i, dry);
      mix.inputs[output.slot].add(i, value);
      include_peak(layer.send_peaks[output.slot], value);
    }
  };

  const bool include_part = layer.data.in_mix(selected);
  const auto* send_only =
      selected && !include_part ? part_send(selected, layer.sends, outputs) : nullptr;

  // Measure the part and its source sends before the shared processors.
  // Solo and headphone taps must not change the next voice choice.
  double energy = 0;
  const auto observe = [&](dsp::sample_pair sample) {
    energy += sample.left * sample.left + sample.right * sample.right;
  };
  audio.with_layout([&]<bool stereo>() {
    const auto position = [&](unsigned i, double a, double b) -> dsp::sample_pair {
      if constexpr (stereo) {
        const double mid = (a + b) * .5;
        const double side = (a - b) * .5 * width(i);
        return {(mid + side) * left(i), (mid - side) * right(i)};
      }
      return {a * left(i), a * right(i)};
    };

    const auto& other = stereo ? audio.right : audio.left;
    const auto accumulate = [&](unsigned i, double gain) {
      const double a = audio.left.dry[i] * gain;
      const double b = other.dry[i] * gain;
      const auto dry = position(i, a, b);
      observe(dry);
      add(full, i, dry);
      return dry;
    };

    // a source send skips the part inserts but follows the played note's
    // envelope, velocity, level and pan.
    for (unsigned j = 0; j < audio.copy_count; ++j) {
      const auto& copy = audio.copied[j];
      const auto& send = audio.sends[j];
      if (!send.from && !send.to) {
        continue;
      }
      const bool include_copy =
          include_part || (selected && layer.copies[j].controls.spec().id == selected);
      for (unsigned i = 0; i < time.frames; ++i) {
        const double gain = level_at(i) * send.gain(i * audio.slew);
        const auto value = position(i, copy.left[i] * gain, stereo ? copy.right[i] * gain : 0);
        observe(value);
        include_peak(layer.copies[j].peak, value);
        full.inputs[send.slot].add(i, value);
        if (include_copy) {
          isolated.inputs[send.slot].add(i, value);
        }
        if (audio.monitor_send == j) {
          tap.add(i, value);
        }
      }
    }

    // keep the ordinary stereo sum free of per-sample monitoring and fade branches.
    if (layer.listeners.empty() && !level.step && !audio.output_touch.moving &&
        fade.settled(time.now) && selection.settled(time.now) && !include_part && !send_only &&
        audio.capture == part_audio::probe::none) {
      const double gain = level_at(0);
      for (unsigned i = 0; i < time.frames; ++i) {
        accumulate(i, gain);
      }
      return;
    }

    for (unsigned i = 0; i < time.frames; ++i) {
      const double gain = level_at(i);
      const auto dry = accumulate(i, gain);
      for (auto* input : layer.listeners) {
        input->add(i, dry);
      }
      if (include_part) {
        add(isolated, i, dry);
      } else if (send_only) {
        isolated.inputs[send_only->slot].add(i, sent(*send_only, i, dry));
      }
      if (audio.capture == part_audio::probe::tap) {
        tap.add(i, position(i, audio.left.tap[i] * gain, other.tap[i] * gain));
      } else if (audio.capture == part_audio::probe::part) {
        tap.add(i, dry);
      } else if (audio.capture == part_audio::probe::group) {
        tap.add(i, sent(audio.tapped, i, dry));
      }
    }
  });
  const unsigned end = time.frames - 1;
  full.remember(index, end, input_count, direct_is_dry);
  if (selected) {
    isolated.remember(index, end, input_count, direct_is_dry);
  }
  if (audition.probe || probe_gain > 0) {
    tap.remember(index, end, tap);
  }
  for (auto* input : layer.listeners) {
    input->remember(index, end, *input);
  }
  return energy;
}

void mixer::process_bus(
    std::span<insert> bus, const shared_controls& controls, double bpm, unsigned frames
) noexcept {
  auto process = [&](stereo_mix& mix, unsigned slot, const monitor& listen) {
    std::array<insert_renderer<2>::signal, limits::bus> inputs;
    for (unsigned i = 0; i < input_count; ++i) {
      auto& input = direct_is_dry && i == 0 ? mix.dry : mix.inputs[i];
      inputs[i] = {&input.left, &input.right};
    }
    insert_renderer<2>::block block{
        {&mix.dry.left, &mix.dry.right},
        {&tap.left, &tap.right},
        slot,
        frames,
        rate,
        60,
        stroke::shared,
        {inputs.data(), input_count}
    };
    block.bpm = bpm;
    inserts.process(bus, block, listen, [&](const target& node) {
      return node.read(current, controls);
    });
  };
  process(full, 0, audition.solo ? monitor{} : audition);
  if (selected) {
    process(isolated, 1, audition.solo ? audition : monitor{});
  }
}

void mixer::finish(
    std::span<insert> bus,
    const shared_controls& controls,
    const target& main,
    double bpm,
    std::span<float> left,
    std::span<float> right
) noexcept {
  const auto frames = unsigned(left.size());
  process_bus(bus, controls, bpm, frames);
  // Start counting after the crossfade. A snare caught from a short
  // listen must not bring the previous branch along with it.
  if (pressed || audition.solo) {
    const bool settled = pressed ? probe_gain == 1 && tap_change.position >= 1
                                 : !probe_gain && solo_gain == 1 && solo_change.position >= 1;
    heard = settled ? std::min(heard + frames, history) : 0;
  }
  if (selected) {
    solo_change.apply(isolated.dry, frames, rate);
  }
  if (audition.probe || probe_gain > 0) {
    if (cursor.active()) {
      cursor.apply(tap, frames);
    }
    tap_change.apply(tap, frames, rate);
  }
  const auto& output = main.read(current, controls).values;
  const double target = signal::gain(output.level());
  // preroll silence must not change the attack of the first note.
  if (!volume) {
    volume = target;
  }
  const double width = output.stereo() * .005;
  const double fade = 250 / rate;

  for (unsigned i = 0; i < frames; ++i) {
    double l = double(full.dry.left[i]);
    double r = double(full.dry.right[i]);

    if (selected) {
      solo_gain = signal::unit(solo_gain + (audition.solo ? fade : -fade));
      l = std::lerp(l, double(isolated.dry.left[i]), solo_gain);
      r = std::lerp(r, double(isolated.dry.right[i]), solo_gain);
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

  if (audition.probe && !pressed && !probe_gain) {
    audition.probe = 0;
    cursor = {};
  }
  if (!audition.solo && !solo_gain) {
    selected = 0;
  }
}
} // namespace knf::player
