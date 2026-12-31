#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/sources/oscillator.hpp"
#include "knf/patch/wavetable.hpp"

#include <algorithm>
#include <span>
#include <vector>

namespace knf::dsp {

// pitch, phase and warp act after the drawing is reconstructed. keys with
// the same scan and odd balance can read one set of rows at different rates.
struct table_workspace {
  struct motion {
    double x, dx, y, dy, odd, delta;
    unsigned frames;

    bool operator==(const motion&) const = default;
  };

  struct request {
    unsigned taps_per_key{};
    std::span<const wavetable::band> levels{};
  };

  struct period {
    const float* data{};
    unsigned stride{}, frames{};

    void expire(unsigned frame) noexcept {
      if (stride && frame >= frames) {
        *this = {};
      }
    }

    const float* at(unsigned frame) const noexcept {
      return data + frame * stride;
    }
  };

  struct lane {
    motion last{};
    bool shared{}, ready{};
    unsigned first{}, end{};

    // adjacent notes can ask for overlapping pairs of pitch bands. keep a
    // contiguous strip and extend it only when a new band is actually read.
    period hold(
        std::span<const wavetable::band> levels, float* data, unsigned stride, auto prepare
    ) noexcept {
      const auto start = levels.front().offset - wavetable::guard;
      const auto stop = levels.back().offset + levels.back().length + wavetable::guard;
      if (stop - start > stride) {
        return {};
      }
      if (!ready || start < first || start > end || stop > first + stride) {
        first = end = start;
      }

      for (const auto& level : levels) {
        const auto offset = level.offset - wavetable::guard;
        if (offset >= end) {
          prepare(data + (offset - first), level, stride);
          end = level.offset + level.length + wavetable::guard;
        }
      }
      ready = true;
      return {data + (start - first), stride, last.frames};
    }
  };

  static constexpr auto slots = std::tuple_size_v<oscillator_bank::heads>;

  // budget a 128-point full-bandwidth row for each member. drawings with
  // a separate path also need two selected periods, capped at one more row.
  static constexpr unsigned base_width = 3 * 64 + 2 * wavetable::guard;

  static unsigned width_for(const wavetable& waves) noexcept {
    const auto& layout = waves.storage();
    if (waves.interpolation() != table_mode::spectral || !layout.group.first) {
      return base_width;
    }

    const auto extra = 2 * (layout.selected.length + 2 * wavetable::guard);
    return base_width + std::min(extra, base_width);
  }

  explicit table_workspace(unsigned width = base_width) : samples(quantum * slots * width) {}

  std::vector<float> samples;
  std::array<lane, slots> full, primary, group;
  const wavetable* owner{};
  bool split{}, projected{};
  unsigned keys_left{1};

  void clear() noexcept {
    owner = nullptr;
  }

  template <bool selected>
  period read(
      const wavetable& waves,
      table_output output,
      unsigned slot,
      motion path,
      request demand,
      auto prepare
  ) noexcept {
    const bool separate = output != table_output::all;
    if (owner != &waves || split != separate) {
      // a cold chord can share immediately. alternating drawings must
      // show a matching read before spending work on an entire row.
      const lane initial{.shared = !owner};
      full.fill(initial);
      primary.fill(initial);
      group.fill(initial);
      owner = &waves;
      split = separate;
    }

    const auto& detail = waves.storage().selected;
    const auto& level = selected ? detail : waves.bands().back();
    const bool hold = !demand.levels.empty();
    const unsigned width = hold ? 2 * base_width : level.length + 2 * wavetable::guard;

    // both narrow paths must stay valid for the whole read. place them
    // first and use the remaining space for complete periods.
    const auto reserved = split ? slots * (detail.length + 2 * wavetable::guard) : 0;
    const bool moved = output == table_output::group;
    const auto first = selected ? (moved ? reserved : 0) : 2 * reserved;
    const auto start = first + slot * width;
    if (slot >= slots || path.frames > quantum || (start + width) * quantum > samples.size()) {
      return {};
    }

    // lookahead trades slots for a pair of pitch bands. the selected
    // periods live in their own region, so they survive the change of stride.
    if (!selected && hold != projected) {
      for (auto& row : full) {
        row.ready = false;
      }
      projected = hold;
    }

    auto& lanes = selected ? (moved ? group : primary) : full;
    auto& entry = lanes[slot];
    auto* data = samples.data() + start * quantum;

    // a per-key route can move every scan differently, even in a chord.
    // after a miss, wait for a second reader on the same trajectory.
    if (entry.last != path) {
      const bool shared = entry.shared;
      entry = {path};
      if (!shared) {
        return {};
      }
    } else {
      entry.shared = true;
    }

    if (hold) {
      return entry.hold(demand.levels, data, width, prepare);
    }
    if (!entry.ready && keys_left * demand.taps_per_key >= level.length + level.length / 3) {
      prepare(data, level, width);
      entry.ready = true;
    }
    return entry.ready ? period{data, width, path.frames} : period{};
  }
};

} // namespace knf::dsp
