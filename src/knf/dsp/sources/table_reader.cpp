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

void blend_return(
    const render_slice& time,
    source_output& out,
    const source_output& start,
    ramp home,
    table_output mode
) noexcept {
  for (unsigned i = 0; i < time.frames; ++i) {
    const double mix = signal::unit(home(i));
    crossfade(out, start, i, signal::smoothstep(mix), mode);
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
    table_step step,
    table_output read,
    const table_group_scan* group
) const noexcept {
  source_output first, second;
  const table_frame now{
      step,
      read,
      group,
      returning(step) ? &first : nullptr,
      group && returning(group->step) ? &second : nullptr
  };
  const auto render = [&] {
    bank.render(model, nullptr, time, input, out, now);
    if (group) {
      group->out.stereo = out.stereo;
    }
  };

  if (!older) {
    render();
  } else {
    // advance the real voice once. blend drawings before their loop returns
    // so a held edit stays identical across host buffer boundaries.
    auto prior = bank;
    const module_view before{model.values, *older};
    source_output previous, moved, old_first, old_second;
    auto old = now;
    old.home = now.home ? &old_first : nullptr;
    old.group_home = now.group_home ? &old_second : nullptr;
    if (group) {
      auto positions = group->positions;
      const table_group_scan other{group->controls, group->step, positions, moved};
      old.group = &other;
      prior.render(before, nullptr, time, input, previous, old);
    } else {
      prior.render(before, nullptr, time, input, previous, old);
    }

    render();
    first.stereo = second.stereo = out.stereo;
    for (unsigned i = 0; i < time.frames && fade(i) > 0; ++i) {
      crossfade(out, previous, i, fade(i), read);
      if (group) {
        crossfade(group->out, moved, i, fade(i), table_output::group);
      }
      if (now.home) {
        crossfade(first, old_first, i, fade(i), read);
      }
      if (now.group_home) {
        crossfade(second, old_second, i, fade(i), table_output::group);
      }
    }
  }

  if (now.home) {
    blend_return(time, out, first, step.home, read);
  }
  if (now.group_home) {
    blend_return(time, group->out, second, group->step.home, table_output::group);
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
    frame(bank, {primary, model.drawing}, out, step, read);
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
  source_output moved;
  const table_group_scan next{
      controls, group, other.positions, moved, older ? nullptr : workspace
  };
  frame(bank, {primary, model.drawing}, out, main, table_output::split, &next);
  replace_group(out, moved, time.frames, time.ramp_to(other.level, independent ? 1 : 0));
  if (!other.level) {
    other = {.level = 0};
  }
}

} // namespace knf::dsp
