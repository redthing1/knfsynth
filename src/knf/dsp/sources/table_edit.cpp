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

namespace {

void render_table(
    oscillator_bank& bank,
    module_view model,
    const render_slice& time,
    const source_input* input,
    const drawing_data& older,
    double& amount,
    source_output& out
) noexcept {
  if (!amount) {
    bank.render(model, nullptr, time, input, out);
    return;
  }

  // both drawings see the same modulation and phase. advance the real
  // voice once and pass the blended result to any downstream oscillator.
  auto prior = bank;
  const module_view before{model.values, older};
  source_output previous;
  prior.render(before, nullptr, time, input, previous);
  bank.render(model, nullptr, time, input, out);

  const double step = 1 / (.002 * time.rate);
  for (unsigned i = 0; i < time.frames && amount > 0; ++i) {
    out.audio[i] += amount * (previous.audio[i] - out.audio[i]);
    if (out.stereo) {
      out.side[i] += amount * (previous.side[i] - out.side[i]);
    }
    amount = std::max(0., amount - step);
  }
}

} // namespace

void source_voices::table_edit::render(
    unsigned slot,
    stroke scope,
    unsigned outlet,
    oscillator_bank& bank,
    module_view model,
    const render_slice& time,
    const source_input* input,
    source_output& out
) noexcept {
  auto& note = notes[slot];
  note.playing = scope;
  const auto& older = history[unsigned(note.previous)];
  if (outlet) {
    // listen from the live phase and stereo layout. only the copy ignores
    // position modulation. switching frames glides over one control interval.
    const auto& waves = drawing_as<wavetable>(model.drawing);
    const unsigned frame = std::min(outlet, waves.size()) - 1;
    auto locked = bank;
    auto controls = model.values;
    controls[param::seek] = waves.position(frame) * 100;
    controls[param::row] = waves.height(frame) * 100;
    controls[param::spread_x] = controls[param::spread_y] = 0;
    locked.seek(note.preview);

    auto fade = note.amount;
    source_output detail;
    render_table(locked, {controls, model.drawing}, time, input, older, fade, detail);
    note.preview = locked.position();
    std::copy_n(detail.audio.begin(), time.frames, out.detail.begin());
    if (detail.stereo) {
      std::copy_n(detail.side.begin(), time.frames, out.detail_side.begin());
    }
  } else {
    note.preview = {};
  }
  render_table(bank, model, time, input, older, note.amount, out);
}

} // namespace knf::dsp
