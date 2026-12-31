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

} // namespace

bool renderer::generate(
    path& layer,
    const note_input& key,
    const part_clock& local,
    const monitor& listen,
    dsp::render_slice slice,
    unsigned offset,
    double pitch,
    part_audio& audio
) noexcept {
  const auto& note = key.member.note;
  const auto slot = local.state.voice;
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
    settings[i].glide = slice.glide;
    if (sources[i].ports.audio) {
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
    slice.glide = settings[i].glide;
    const bool tapped = listen.probe == node.controls.spec().id && model.values.on();
    const bool strike = listen.strike.hand == node.controls.spec().id &&
                        model.kind() == module_kind::contact && model.values.on();
    const auto outlet = strike ? listen.strike.mask : tapped ? listen.outlet : 0;
    const auto* input = node.ports.bind(i, links[i], buffer, triggers);
    if (node.stream) {
      links[i].part = &node.stream->from->audio;
      links[i].board = node.stream->board.get();
      links[i].tape = links[i].board ? nullptr : &node.stream->tape;
      links[i].offset = offset;
      links[i].key_age = slice.frame - note.start;
      input = &links[i];
    }

    const auto& main = node.output;
    const auto& band = node.band;
    const bool move_main = !inputs.empty() && main.moving(note.start, slice.frame, slice.rate);
    const bool move_band =
        !inputs.empty() && node.can_split && band.moving(note.start, slice.frame, slice.rate);
    const bool split = node.can_split && (main.target != band.target || move_main || move_band);

    buffer.clock = node.outputs.empty() ? nullptr : &clocks[i];
    buffer.audition = nullptr;
    if (outlet >= source_taps::member && is_oscillator(model.kind())) {
      buffer.audition = &layer.auditions[slot];
      buffer.audition->select(listen.probe, outlet, slice);
    }
    node.voices.render(
        slot, model, slice, input, buffer, note.scope, outlet, split || node.copy_band
    );
    if (strike) {
      std::copy_n(buffer.detail.begin(), slice.frames, buffer.audio.begin());
      if (buffer.events) {
        buffer.events->isolate(outlet);
      }
    }
    if (!node.hit_clocks.empty()) {
      const auto events = buffer.events->read();
      for (const auto index : node.hit_clocks) {
        key.movements[index].hear(model.kind(), events);
      }
    }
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
      node.voices.mix(slot, model, slice, buffer, to);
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
      node.voices.mix(slot, model, slice, buffer, to);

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

    if (node.stops.empty() && node.mod_fx.empty()) {
      continue;
    }
    insert_renderer<1>::block io{
        {&buffer.audio}, {&audio.left.tap}, slot, slice.frames, slice.rate, pitch, note.scope
    };
    io.before_amp = true;
    const auto read = [&](const target& control) {
      return control.read(current, note.scope, note.controls, &local);
    };
    const auto send = [&](const modulation_stop& stop) {
      if (stop.filter) {
        std::copy_n(buffer.audio.begin(), slice.frames, taps[*stop.filter].begin());
      }
      for (const auto index : stop.wires) {
        auto& output = node.outputs[index];
        const auto link = read(output.controls);
        links[*output.to].add(buffer, model.values, link.values, slice, output.motion[slot]);
      }
    };

    // an off source supplies zeroes to its filter taps. freeze its effects.
    const auto chain = model.values.on() ? node.mod_fx : std::span<insert>{};
    if (mono.modulate(chain, node.stops, io, listen, read, send)) {
      if (right) {
        std::copy_n(audio.left.tap.begin(), slice.frames, right->tap.begin());
      }
      capture = true;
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
