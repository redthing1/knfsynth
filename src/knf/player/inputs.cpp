#include "knf/player/render.hpp"

#include <algorithm>

namespace knf::player {
namespace {

void distribute(
    std::span<dsp::stereo> inputs,
    const dsp::stereo& signal,
    const source_route& route,
    const dsp::render_slice& slice,
    const part_audio& audio
) noexcept {
  audio.with_layout([&]<bool wide>() {
    for (unsigned path = 0; path < inputs.size(); ++path) {
      if (path != route.target && !route.from[path]) {
        continue;
      }
      auto& lane = inputs[path];
      for (unsigned i = 0; i < slice.frames; ++i) {
        const double gain = route.weight(path, route.progress(slice.frame + i, slice.rate));
        lane.left[i] += float(signal.left[i] * gain);
        if constexpr (wide) {
          lane.right[i] += float(signal.right[i] * gain);
        }
      }
    }
  });
}

std::span<insert> modulation_path(source& node, unsigned slot, node_id probe) noexcept {
  // a live wire can switch from sync to audio on the next tick. keep its
  // signal running through depth and bypass moves, just like a filter tap.
  const auto connected = [](const oscillator_output& link) { return link.to.has_value(); };
  if (node.mod_fx.empty() || node.tap || std::ranges::any_of(node.outputs, connected)) {
    return node.mod_fx;
  }
  const auto heard = [&](const insert& stage) { return stage.controls.spec().id == probe; };
  if (probe && std::ranges::any_of(node.mod_fx, heard)) {
    return node.mod_fx;
  }

  // retire a disconnected tail once. reconnecting must not replay old energy.
  for (auto& stage : node.mod_fx) {
    if (stage.switches[slot].gain >= 0) {
      stage.reset(slot);
    }
  }
  return {};
}

} // namespace

bool renderer::generate(
    path& layer,
    const voice& note,
    const part_clock& local,
    const monitor& listen,
    dsp::render_slice slice,
    double pitch,
    part_audio& audio
) noexcept {
  auto inputs = std::span(lanes).first(layer.inputs.count());
  for (auto& lane : inputs) {
    std::fill_n(lane.left.begin(), slice.frames, 0);
    if (audio.stereo) {
      std::fill_n(lane.right.begin(), slice.frames, 0);
    }
  }
  auto& sources = layer.sources;
  for (unsigned i = 0; i < sources.size(); ++i) {
    const auto& control = sources[i].controls;
    settings[i].model.emplace(control.read(adjustments[i], note.scope, note.controls, &local));
    settings[i].reference = slice.hz;
    if (sources[i].receives) {
      links[i].clear(slice.frames);
    }
  }

  if (!layer.tuning.empty()) {
    tune_sources(layer.tuning, settings);
  }

  bool capture = false;
  for (unsigned i = 0; i < sources.size(); ++i) {
    auto& node = sources[i];
    const auto& model = *settings[i].model;
    slice.hz = settings[i].reference;
    const bool tapped = listen.probe == node.controls.spec().id && model.values.on();
    const auto outlet = tapped ? listen.outlet : 0;
    if (node.trigger_from) {
      links[i].events = triggers[*node.trigger_from].read();
    }
    const auto* input = node.receives || node.trigger_from ? &links[i] : nullptr;
    buffer.events = node.emits_triggers ? &triggers[i] : nullptr;
    if (buffer.events) {
      buffer.events->clear();
    }

    const auto& main = node.output;
    const auto& band = node.band;
    const bool move_main = !inputs.empty() && main.moving(note.start, slice.frame, slice.rate);
    const bool move_band =
        !inputs.empty() && node.can_split && band.moving(note.start, slice.frame, slice.rate);
    const bool split = node.can_split && (main.target != band.target || move_main || move_band);

    buffer.member = nullptr;
    if (outlet >= dsp::source_voices::first_member && is_oscillator(model.kind())) {
      buffer.member = &members[note.slot];
      buffer.member->select(listen.probe, outlet - dsp::source_voices::first_member, slice);
    }
    node.voices.render(
        note.slot, model, slice, input, buffer, note.scope, outlet, split || node.copy_band
    );
    const bool pan = model.values.on() && model.values.pan() != 0;
    if ((buffer.stereo || pan) && !audio.stereo) {
      audio.right.duplicate(audio.left, slice.frames, capture);
      for (auto& lane : inputs) {
        std::copy_n(lane.left.begin(), slice.frames, lane.right.begin());
      }
      for (auto& bus : audio.copies()) {
        std::copy_n(bus.left.begin(), slice.frames, bus.right.begin());
      }
      audio.stereo = true;
    }
    auto* right = audio.stereo ? &audio.right : nullptr;
    dsp::source_destinations to{audio.left, right};
    to.copies = node.copies;
    to.buffers = audio.copies();
    if (inputs.empty()) {
      node.voices.mix(note.slot, model, slice, buffer, to);
    } else {
      // a note can have started between two routing edits. only the
      // outlets that have actually moved since its attack need a fade.
      dsp::stereo rest, selected;
      const auto place = [&](const source_route& route, bool moving, dsp::stereo& temp) {
        if (!moving) {
          return &inputs[route.target];
        }
        temp.clear(slice.frames);
        return &temp;
      };
      to.lane = place(main, move_main, rest);
      if (split) {
        to.band = place(band, move_band, selected);
      }
      node.voices.mix(note.slot, model, slice, buffer, to);

      if (move_main) {
        distribute(inputs, rest, main, slice, audio);
      }
      if (move_band) {
        distribute(inputs, selected, band, slice, audio);
      }
    }

    if (tapped) {
      audio.left.listen(buffer, slice.frames, 1);
      if (right) {
        right->listen(buffer, slice.frames, -1);
      }
      capture = true;
    }

    // the mixer, copies and headphones have taken the source. process its
    // centre once in place. sync reads the separate fractional clock edges.
    const auto modulation = modulation_path(node, note.slot, listen.probe);
    if (!modulation.empty() && model.values.on()) {
      insert_renderer<1>::block io{
          {&buffer.audio},
          {&audio.left.tap},
          note.slot,
          slice.frames,
          slice.rate,
          pitch,
          note.scope
      };
      io.before_amp = true;
      const auto read = [&](const target& control) {
        return control.read(current, note.scope, note.controls, &local);
      };
      if (mono.process(modulation, io, listen, read).tapped) {
        if (right) {
          std::copy_n(audio.left.tap.begin(), slice.frames, right->tap.begin());
        }
        capture = true;
      }
    }

    if (node.tap) {
      std::copy_n(buffer.audio.begin(), slice.frames, taps[*node.tap].begin());
    }
    for (const auto& output : node.outputs) {
      if (output.to) {
        control_values scratch;
        const auto link = output.controls.read(scratch, note.scope, note.controls, &local);
        links[*output.to].add(buffer, model.values, link.values, slice);
      }
    }
  }

  // the dry side of the mixer receives every source exactly once.
  if (!inputs.empty()) {
    audio.with_layout([&]<bool wide>() {
      for (const auto& lane : inputs) {
        for (unsigned i = 0; i < slice.frames; ++i) {
          audio.left.dry[i] += lane.left[i];
          if constexpr (wide) {
            audio.right.dry[i] += lane.right[i];
          }
        }
      }
    });
  }
  return capture;
}

} // namespace knf::player
