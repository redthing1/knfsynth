#include "knf/dsp/signal.hpp"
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

namespace {

void crossfade(
    source_output& out, const source_output& from, unsigned i, double amount, bool group
) noexcept {
  out.audio[i] += amount * (from.audio[i] - out.audio[i]);
  if (out.stereo) {
    out.side[i] += amount * (from.side[i] - out.side[i]);
  }
  if (group) {
    out.detail[i] += amount * (from.detail[i] - out.detail[i]);
    if (out.stereo) {
      out.detail_side[i] += amount * (from.detail_side[i] - out.detail_side[i]);
    }
  }
}

void render_table(
    oscillator_bank& bank,
    module_view model,
    const render_slice& time,
    const source_input* input,
    const drawing_data& older,
    double& amount,
    source_output& out,
    bool group = false,
    double travel = 0
) noexcept {
  if (!amount) {
    bank.render(model, nullptr, time, input, out, travel, group);
    return;
  }

  // both drawings see the same modulation and phase. advance the real
  // voice once and pass the blended result to any downstream oscillator.
  auto prior = bank;
  const module_view before{model.values, older};
  source_output previous;
  prior.render(before, nullptr, time, input, previous, travel, group);
  bank.render(model, nullptr, time, input, out, travel, group);

  const double step = 1 / (.002 * time.rate);
  for (unsigned i = 0; i < time.frames && amount > 0; ++i) {
    crossfade(out, previous, i, amount, group);
    amount = std::max(0., amount - step);
  }
}

void render_path(
    oscillator_bank& bank,
    module_view model,
    const render_slice& time,
    const source_input* input,
    const drawing_data& older,
    double& amount,
    source_output& out,
    table_step step,
    bool group
) noexcept {
  if (!step.home.start && !step.home.step) {
    render_table(bank, model, time, input, older, amount, out, group, step.travel);
    return;
  }

  // during the return read both ends at identical oscillator phases.
  // the next pass inherits the starting waves, including unison offsets.
  auto home = bank;
  home.seek({});
  auto head_amount = amount;
  source_output head;
  render_table(home, model, time, input, older, head_amount, head, group);
  render_table(bank, model, time, input, older, amount, out, group, step.travel);

  for (unsigned i = 0; i < time.frames; ++i) {
    const double mix = signal::unit(step.home(i));
    const double weight = signal::smoothstep(mix);
    crossfade(out, head, i, weight, group);
  }
  if (step.closing) {
    bank = home;
  }
}
} // namespace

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
  const bool group = split || out.monitor_detail;
  if (out.monitor_preview) {
    // listen from the live phase and stereo layout. only the copy ignores
    // position modulation. switching frames glides over one control interval.
    note.isolated =
        outlet == selected_cycle && std::holds_alternative<drawing_ptr<wavetable>>(isolated);
    const auto& drawing = note.isolated ? isolated : model.drawing;
    const auto& waves = drawing_as<wavetable>(drawing);
    const unsigned frame = std::min(outlet, waves.size()) - 1;
    auto locked = bank;
    auto controls = model.values;
    controls[param::seek] = waves.position(frame) * 100;
    controls[param::row] = waves.height(frame) * 100;
    controls[param::spread_x] = controls[param::spread_y] = 0;
    locked.seek(note.preview);

    auto fade = note.amount;
    source_output detail;
    if (note.isolated) {
      render_table(locked, {controls, drawing}, time, input, former, note.fading, detail);
    } else {
      render_table(locked, {controls, drawing}, time, input, older, fade, detail);
    }
    note.preview = locked.position();
    std::copy_n(detail.audio.begin(), time.frames, out.preview.begin());
    if (detail.stereo) {
      std::copy_n(detail.side.begin(), time.frames, out.preview_side.begin());
    }
  } else {
    note.preview = {};
    note.isolated = false;
  }
  if (model.values.clock() == 3) {
    note.path = {};
    render_table(bank, model, time, input, older, note.amount, out, group);
    return;
  }

  const auto step = note.path.advance(time, model.values);
  if (model.values.reverse()) {
    // swap after modulation so the same gesture still controls each end.
    auto m = model.values;
    std::swap(m[param::seek], m[param::end]);
    std::swap(m[param::row], m[param::end_row]);
    render_path(bank, {m, model.drawing}, time, input, older, note.amount, out, step, group);
  } else {
    render_path(bank, model, time, input, older, note.amount, out, step, group);
  }
}

} // namespace knf::dsp
