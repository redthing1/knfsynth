#pragma once

#include "knf/dsp/sources/table.hpp"
#include "knf/dsp/sources/voice.hpp"

namespace knf::dsp {

struct table_tuning {
  oscillator_rates rates;
  bool clock_only;
  const table_motion& modulation;
};

// the paths and any live edit share a single clock. combine their contributions
// before sync so both outlets have one history through all the transitions.
class table_voice {
  using outputs = table_scan::outputs;

  static outputs mix(outputs a, outputs b, double amount) noexcept {
    return {
        a.full + amount * (b.full - a.full), a.selected + amount * (b.selected - a.selected)
    };
  }

  struct drawing {
    table_scan::scratch storage, extra, start, group_start;
    std::optional<table_bands> bands;
    std::optional<table_scan> primary, moved, first, second;
    table_scan::companions heads;

    void prepare(
        module_view model,
        const render_slice& slice,
        table_tuning tuning,
        member_shift shift,
        table_position& position,
        table_position* cursor,
        const table_frame& table
    ) noexcept {
      const auto& m = model.values;
      const auto* group = table.group;
      auto* workspace = table.workspace;

      const auto& [step, spread, side] = tuning.rates;
      auto& pitch = bands.emplace(model, side);
      if (!tuning.clock_only) {
        pitch.track(tuning.modulation, step, side);
      }

      if (group && group->amount.start == 1 && !group->amount.step) {
        shift.read = table_output::remainder;
      }
      primary.emplace(
          m, slice, pitch, shift, position, tuning.clock_only ? nullptr : &storage, workspace
      );
      position.pass.hz = float(step * slice.rate);
      if (group) {
        const member_shift offset{
            shift.phase, shift.lane, group->step.travel, table_output::group, shift.slot
        };
        heads.group = &moved.emplace(
            group->controls,
            slice,
            pitch,
            offset,
            *cursor,
            tuning.clock_only ? nullptr : &extra,
            workspace
        );
        cursor->pass.hz = position.pass.hz;
      }

      // a loop returns to its exact start even if the other path keeps moving.
      const auto rewind = [&](std::optional<table_scan>& head,
                              table_scan::scratch& buffer,
                              const control_values& controls,
                              table_output read,
                              table_position& target,
                              table_step step) -> table_scan* {
        if (!step.home.start && !step.home.step) {
          return nullptr;
        }
        table_position initial{};
        auto& prepared = head.emplace(
            controls,
            slice,
            pitch,
            member_shift{shift.phase, shift.lane, 0, read, shift.slot},
            initial,
            tuning.clock_only ? nullptr : &buffer
        );
        if (step.closing) {
          initial.pass.hz = position.pass.hz;
          target = initial;
        }
        return &prepared;
      };
      heads.home = rewind(first, start, m, shift.read, position, table.step);
      if (group) {
        heads.group_home = rewind(
            second, group_start, group->controls, table_output::group, *cursor, group->step
        );
      }
    }

    void nominal() noexcept {
      primary->nominal();
      for (auto* scan : {heads.group, heads.home, heads.group_home}) {
        if (scan) {
          scan->nominal();
        }
      }
    }

    void hold(unsigned i, bool stereo) noexcept {
      primary->hold(storage, i, sync_jump::probe_reads, stereo);
      if (moved) {
        moved->hold(extra, i, sync_jump::probe_reads, stereo);
      }
    }

    outputs read(
        const table_frame& table, unsigned i, double main, double side, double spread
    ) noexcept {
      const auto frame = primary->together(heads, i, main, side, spread);
      auto value = frame.main;
      const auto weight = [i](table_step step) {
        return signal::smoothstep(signal::unit(step.home(i)));
      };
      if (heads.home) {
        value = mix(value, frame.home, weight(table.step));
      }
      if (const auto* group = table.group) {
        double selected = frame.moved;
        if (heads.group_home) {
          selected += weight(group->step) * (frame.group_home - selected);
        }
        const double delta = group->amount(i) * (selected - value.selected);
        value.full += delta;
        value.selected += delta;
      }
      return value;
    }
  };

  const table_frame& table;
  double spread;
  drawing current, older;
  bool continuous;

  // sync probes and lookahead may revisit a different set of rows after
  // the forward pass has finished. resolve these against the current heads.
  outputs revisit(unsigned i, double main, double side) noexcept {
    const auto value = current.read(table, i, main, side, spread);
    if (table.older && table.fade(i) > 0) {
      return mix(value, older.read(table, i, main, side, spread), table.fade(i));
    }
    return value;
  }

public:
  table_voice(
      module_view model,
      const render_slice& slice,
      table_tuning tuning,
      member_shift shift,
      table_position& position,
      const table_frame& frame
  ) noexcept
      : table(frame), spread(tuning.rates.spread) {
    auto* cursor = table.group ? &table.group->positions[shift.slot] : nullptr;
    if (table.older) {
      auto before = position;
      auto group_before = cursor ? *cursor : table_position{};
      older.prepare(
          {model.values, *table.older}, slice, tuning, shift, before, &group_before, table
      );
    }
    current.prepare(model, slice, tuning, shift, position, cursor, table);
    continuous = !table.older && current.primary->can_stream(current.heads);
  }

  outputs read(unsigned i, double main, double side) noexcept {
    if (!continuous) {
      return revisit(i, main, side);
    }
    if (spread > 0) {
      return current.primary->stream<2>(
          current.heads.group, i, main, signal::fraction(side), spread
      );
    }
    return current.primary->stream<1>(current.heads.group, i, main, 0, spread);
  }

  template <bool split>
  void project(
      const projected_cycle::voice& send,
      std::span<const phase_sample> samples,
      oscillator_rates rates,
      double phase_step
  ) noexcept {
    current.nominal();
    double upper = current.bands->highest();
    if (table.older) {
      older.nominal();
      upper = std::max(upper, older.bands->highest());
    }

    const bool alone = !table.older && !table.group && !current.heads.home;
    for (unsigned i = 0; i < samples.size(); ++i) {
      if (!send.cycle->active(i)) {
        continue;
      }
      const unsigned frame = i + unsigned(send.cycle->advance(i) + .5);
      current.hold(frame, spread > 0);
      if (table.older && table.fade(frame) > 0) {
        older.hold(frame, spread > 0);
      }

      const auto& sample = samples[i];
      const double offset = sample.side - sample.main;
      const double slip = rates.side_rate - rates.step;
      if constexpr (!split) {
        if (alone && current.primary->plain(frame)) {
          const auto& scan = *current.primary;
          send.together<false>(
              i, sample.main, rates.step + phase_step, upper, [&](double p, double t) {
                double a = scan.fixed(p);
                if (spread) {
                  const double b = scan.fixed(signal::fraction(p + offset + t * slip));
                  a += .5 * spread * (b - a);
                }
                return outputs{a, 0};
              }
          );
          continue;
        }
      }
      send.together<split>(
          i, sample.main, rates.step + phase_step, upper, [&](double p, double t) {
            return revisit(frame, p, p + offset + t * slip);
          }
      );
    }
  }

  sync_delta difference(unsigned i, const sync_jump& change) noexcept {
    current.hold(i, spread > 0);
    if (table.older && table.fade(i) > 0) {
      older.hold(i, spread > 0);
    }
    return change.difference([&](double p, double q) { return revisit(i, p, q); });
  }
};

} // namespace knf::dsp
