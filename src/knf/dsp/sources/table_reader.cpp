#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/source.hpp"

#include <algorithm>

namespace knf::dsp {
namespace {

void crossfade(
    source_output& out, const source_output& from, unsigned i, double amount, table_output read
) noexcept {
  out.audio[i] += amount * (from.audio[i] - out.audio[i]);
  if (out.stereo) {
    out.side[i] += amount * (from.side[i] - out.side[i]);
  }
  if (read == table_output::split) {
    out.detail[i] += amount * (from.detail[i] - out.detail[i]);
    if (out.stereo) {
      out.detail_side[i] += amount * (from.detail_side[i] - out.detail_side[i]);
    }
  }
}

void replace_group(
    source_output& out, const source_output& next, unsigned frames, ramp amount
) noexcept {
  const auto replace = [&](sample_block& full, sample_block& group, const sample_block& moved) {
    for (unsigned i = 0; i < frames; ++i) {
      // move only the selected contribution, even when the two outputs
      // meet again before a nonlinear stage or drive another oscillator.
      const auto delta = float(amount(i) * (moved[i] - group[i]));
      full[i] += delta;
      group[i] += delta;
    }
  };
  replace(out.audio, out.detail, next.audio);
  if (out.stereo) {
    replace(out.side, out.detail_side, next.side);
  }
}

table_step advance(const render_slice& time, table_path& path, control_values& m) noexcept {
  if (m.clock() == 3) {
    path = {};
    return {};
  }
  const auto step = path.advance(time, m);
  if (m.reverse()) {
    // swap after modulation so the same gesture still controls each end.
    std::swap(m[param::seek], m[param::end]);
    std::swap(m[param::row], m[param::end_row]);
  }
  return step;
}

bool returning(table_step step) noexcept {
  return step.home.start || step.home.step;
}

} // namespace

void table_reader::fade_from(const drawing_data& drawing, double& amount) noexcept {
  if (amount > 0) {
    older = &drawing;
    fade = {amount, -1 / (.002 * time.rate)};
    amount = std::max(0., fade(time.frames));
  }
}

void table_reader::frame(
    oscillator_bank& bank,
    module_view model,
    source_output& out,
    table_output read,
    double travel
) const noexcept {
  if (!older) {
    bank.render(model, nullptr, time, input, out, travel, read);
    return;
  }

  // both drawings see the same modulation and phase. advance the real
  // voice once and pass the blended result to any downstream oscillator.
  auto prior = bank;
  const module_view before{model.values, *older};
  source_output previous;
  prior.render(before, nullptr, time, input, previous, travel, read);
  bank.render(model, nullptr, time, input, out, travel, read);

  for (unsigned i = 0; i < time.frames && fade(i) > 0; ++i) {
    crossfade(out, previous, i, fade(i), read);
  }
}

void table_reader::move(
    oscillator_bank& bank,
    module_view model,
    source_output& out,
    table_step step,
    table_output read
) const noexcept {
  if (!returning(step)) {
    frame(bank, model, out, read, step.travel);
    return;
  }

  // during the return read both ends at identical oscillator phases.
  // the next pass inherits the starting waves, including unison offsets.
  auto home = bank;
  home.seek(table_position{});
  source_output head;
  frame(home, model, head, read);
  frame(bank, model, out, read, step.travel);

  for (unsigned i = 0; i < time.frames; ++i) {
    const double mix = signal::unit(step.home(i));
    const double weight = signal::smoothstep(mix);
    crossfade(out, head, i, weight, read);
  }
  if (step.closing) {
    bank = home;
  }
}

void table_reader::render(
    table_heads& heads, oscillator_bank& bank, module_view model, source_output& out, bool split
) const noexcept {
  auto& other = heads.group;
  const bool independent = model.values.group_clock() != follow_scan &&
                           drawing_as<wavetable>(model.drawing).storage().group.first;
  if (other.level < 0) {
    other.level = independent ? 1 : 0;
  }
  auto primary = model.values;
  if (!independent && !other.level) {
    const auto read = split ? table_output::split : table_output::all;
    const auto step = advance(time, heads.main, primary);
    move(bank, {primary, model.drawing}, out, step, read);
    return;
  }

  // both reads start at the same pitch, phase, drift and stereo placement.
  // only the path and each member's interpolation position survive separately.
  auto controls = model.values;
  for (const auto [main_key, group_key] : group_path) {
    controls[main_key] = controls[group_key];
  }
  if (independent) {
    other.clock = controls.clock();
  } else {
    controls[param::clock] = other.clock;
  }

  if (!other.level && controls.clock() == model.values.clock()) {
    // separating a group during a held chord starts at the exact current
    // position, including a loop return already in progress.
    other.path = heads.main;
    bank.remember(other.positions);
  }

  const auto main = advance(time, heads.main, primary);
  const auto group = advance(time, other.path, controls);
  const module_view voice{primary, model.drawing};
  source_output moved;
  if (older || returning(main) || returning(group)) {
    // during a drawing edit or loop return the two paths can need
    // different crossfades and inherit different ending positions.
    auto reader = bank;
    reader.seek(other.positions);
    move(reader, {controls, model.drawing}, moved, group, table_output::group);
    reader.remember(other.positions);
    move(bank, voice, out, main, table_output::split);
  } else {
    const table_group_scan next{controls, group.travel, other.positions, moved};
    bank.render(voice, nullptr, time, input, out, main.travel, table_output::split, &next);
  }

  replace_group(out, moved, time.frames, time.ramp_to(other.level, independent ? 1 : 0));
  if (!other.level) {
    other = {.level = 0};
  }
}

} // namespace knf::dsp
