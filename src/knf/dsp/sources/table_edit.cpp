#include "knf/dsp/sources/source.hpp"

#include <algorithm>

namespace knf::dsp {

bool source_voices::isolate(drawing_data& wave) noexcept {
  const auto* prepared = std::get_if<drawing_ptr<wavetable>>(&wave);
  if (!edits || !prepared || !prepared->get() || prepared->get()->size() != 1) {
    return false;
  }

  // keep both ends of a short transition. the host reclaims the outgoing
  // drawing after the audio thread has finished with it.
  edits->former.swap(edits->isolated);
  edits->isolated.swap(wave);
  for (auto& note : edits->notes) {
    note.fading = note.isolated ? 1 : 0;
  }
  return true;
}

void source_voices::table_edit::replace(
    const module_spec& model, stroke scope, drawing_data& retired
) noexcept {
  // a first local drawing replaces the shared shape. return the older
  // history to the host for destruction outside the callback.
  auto& old = history[unsigned(scope)];
  if (std::holds_alternative<std::monostate>(retired)) {
    retired = model.drawing;
  }
  old.swap(retired);

  for (auto& note : notes) {
    if (!note.playing) {
      continue;
    }
    const bool shared = &model.shape(*note.playing) == &model.drawing;
    if (scope == stroke::shared ? shared : scope == *note.playing) {
      note.previous = scope;
      note.amount = 1;
    }
  }
}

void source_voices::table_edit::render(
    unsigned slot,
    stroke scope,
    unsigned outlet,
    bool split,
    oscillator_bank& bank,
    module_view model,
    const render_slice& time,
    const source_input* input,
    source_output& out
) noexcept {
  auto& note = notes[slot];
  note.playing = scope;
  const auto& older = history[unsigned(note.previous)];
  if (out.monitor == source_tap::preview) {
    // listen from the live phase and stereo layout. only the copy ignores
    // position modulation. switching frames glides over one control interval.
    note.isolated = outlet == source_taps::cycle &&
                    std::holds_alternative<drawing_ptr<wavetable>>(isolated);
    const auto& drawing = note.isolated ? isolated : model.drawing;
    const auto& waves = drawing_as<wavetable>(drawing);
    const unsigned frame = std::min(outlet, waves.size()) - 1;
    auto locked = bank;
    auto controls = model.values;
    controls[param::seek] = waves.position(frame) * 100;
    controls[param::row] = waves.height(frame) * 100;
    controls[param::spread_x] = controls[param::spread_y] = 0;
    locked.seek(note.preview);

    table_reader audition(time, input);
    auto fade = note.amount;
    source_output detail;
    if (note.isolated) {
      audition.fade_from(former, note.fading);
    } else {
      audition.fade_from(older, fade);
    }
    audition.frame(locked, {controls, drawing}, detail);
    locked.remember(note.preview);
    std::copy_n(detail.audio.begin(), time.frames, out.preview.begin());
    if (detail.stereo) {
      std::copy_n(detail.side.begin(), time.frames, out.preview_side.begin());
    }
  } else if (note.preview.positions.front().x >= 0) {
    note.preview = {};
    note.isolated = false;
  }

  table_reader reader(time, input, workspace);
  reader.fade_from(older, note.amount);
  reader.render(note.heads, bank, model, out, split || out.monitor == source_tap::detail);
}

} // namespace knf::dsp
