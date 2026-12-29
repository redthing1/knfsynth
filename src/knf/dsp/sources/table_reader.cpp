#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/source.hpp"

#include <algorithm>

namespace knf::dsp {
namespace {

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
  bank.render(
      model,
      time,
      input,
      out,
      {.table = {step, read, group, older, fade, older ? nullptr : workspace}}
  );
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
  const auto amount = time.ramp_to(other.level, independent ? 1 : 0);
  const table_group_scan next{controls, group, other.positions, amount};
  frame(bank, {primary, model.drawing}, out, main, table_output::split, &next);
  if (!other.level) {
    other = {.level = 0};
  }
}

} // namespace knf::dsp
