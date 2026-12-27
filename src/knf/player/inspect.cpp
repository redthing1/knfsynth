#include "knf/player/instrument.hpp"

#include <cmath>
#include <utility>

namespace knf::player {
namespace {

void measure(observer& sink, insert& node, unsigned channel, bool stereo) noexcept {
  const auto& spec = node.controls.spec();
  if (spec.kind() != module_kind::ladder) {
    return;
  }

  auto peak = node.processor.take_peak(channel);
  if (stereo) {
    peak = std::max(peak, node.processor.take_peak(channel + 1));
  }
  sink.loss(spec.id, 10 * std::log10(1 + peak));
}

void report(observer& sink, const target& control, const control_values& values) noexcept {
  control.visit(values, [&](node_id id, unsigned port, double value) {
    sink.resolved(id, port, value);
  });
}

void show_layer(
    observer& sink,
    path& layer,
    const voice& note,
    frame now,
    double rate,
    double pitch,
    bool newest
) noexcept {
  control_values amplitude, current;
  const auto [amp, gate, local] = layer.amp.trigger(amplitude, note.scope, note.controls);
  const auto origin = amp.gate() ? note.playing.gate : note.start;
  const double age = 1000. * (now - origin) / rate;
  const bool held = !amp.gate() && !amp.length() && note.playing.gate > now;
  sink.active(layer.data.settings.id, age, held ? -1 : gate, pitch, newest);

  // use the part's own onset and gate for both the sound and the display.
  report(sink, layer.amp, amp);
  const auto describe = [&](const target& control) {
    report(sink, control, control.read(current, note.scope, note.controls, &local).values);
  };
  for (auto& effect : layer.inserts) {
    describe(effect.controls);
    measure(sink, effect, note.slot, false);
  }

  for (auto& source : layer.sources) {
    describe(source.controls);
    const auto& m = source.controls.spec();
    const auto cursor = source.voices.cursor(note.slot);
    if (cursor >= 0 && m.values(note.scope).on()) {
      sink.cursor(m.id, cursor);
    }
  }
}
} // namespace

snapshot instrument::inspect(node_id pad) noexcept {
  const voice* current = nullptr;
  for (unsigned i = notes.size(); i > 0; --i) {
    const auto& candidate = notes[i - 1];
    if (!pad || candidate.playing.trigger.pad == pad) {
      current = &candidate;
      break;
    }
  }

  if (events && loaded) {
    control_values scratch;
    const auto global = shared();
    const auto report_shared = [&](const target& controls) {
      if (global.last) {
        report(*events, controls, controls.read(scratch, global).values);
      }
    };
    report_shared(loaded->output);
    report_shared(loaded->echo);
    for (auto& effect : loaded->bus) {
      report_shared(effect.controls);
      measure(*events, effect, 0, true);
    }

    // the newest note can miss a key split or play only the repeated attack.
    // each layer follows its own most recent sounding voice.
    for (unsigned i = 0; i < loaded->paths.size(); ++i) {
      auto& layer = loaded->paths[i];
      if (pad && layer.data.pad != pad) {
        continue;
      }
      bool newest = true;
      for (unsigned n = notes.size(); n > 0; --n) {
        const auto& note = notes[n - 1];
        if (note.playing.trigger.pad != layer.data.pad || note.playing.rule != layer.input()) {
          continue;
        }
        if (note.active[i]) {
          show_layer(*events, layer, note, now, rate, pitch(note, now), newest);
          break;
        }
        newest = false;
      }
    }
  }

  return {
      current,
      now,
      clock.position / rate,
      current ? pitch(*current, now) : 0,
      std::exchange(mix.peak, 0.),
      notes.size(),
      clock.running,
      clock.step_index()
  };
}

} // namespace knf::player
