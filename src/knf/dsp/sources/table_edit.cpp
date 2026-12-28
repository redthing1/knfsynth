#include "knf/dsp/sources/source.hpp"

#include <algorithm>

namespace knf::dsp {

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
    oscillator_bank& bank,
    module_view model,
    const render_slice& time,
    const source_input* input,
    source_output& out
) noexcept {
  auto& note = notes[slot];
  note.playing = scope;
  if (!note.amount) {
    bank.render(model, nullptr, time, input, out);
    return;
  }

  // both drawings see the same modulation and phase. advance the real
  // voice once and pass the blended result to any downstream oscillator.
  auto prior = bank;
  const module_view before{model.values, history[unsigned(note.previous)]};
  source_output previous;
  prior.render(before, nullptr, time, input, previous);
  bank.render(model, nullptr, time, input, out);

  const double step = 1 / (.002 * time.rate);
  for (unsigned i = 0; i < time.frames && note.amount > 0; ++i) {
    out.audio[i] += note.amount * (previous.audio[i] - out.audio[i]);
    if (out.stereo) {
      out.side[i] += note.amount * (previous.side[i] - out.side[i]);
    }
    note.amount = std::max(0., note.amount - step);
  }
}

} // namespace knf::dsp
