#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/sources/oscillator.hpp"
#include "knf/patch/wavetable.hpp"

namespace knf::dsp {

// pitch, phase and warp act after the drawing is reconstructed. keys with
// the same scan and odd balance can read one set of rows at different rates.
struct table_workspace {
  struct motion {
    double x, dx, y, dy, odd, delta;
    unsigned frames;

    bool operator==(const motion&) const = default;
  };

  struct period {
    const float* data{};
    unsigned stride{};

    const float* at(unsigned frame) const noexcept {
      return data + frame * stride;
    }
  };

  struct lane {
    motion last{};
    unsigned uses{};
    bool ready{};
  };

  static constexpr auto slots = std::tuple_size_v<oscillator_bank::heads>;

  // one 128-point drawing at full bandwidth per member, including guards.
  // the two short group reads take priority when a drawing is split.
  static constexpr unsigned capacity = 3 * 64 + 2 * wavetable::guard;
  std::array<float, quantum * slots * capacity> samples;
  std::array<lane, slots> full, primary, group;
  const wavetable* owner{};
  bool split{};

  void clear() noexcept {
    owner = nullptr;
  }

  template <bool selected>
  period read(
      const wavetable& waves,
      table_output output,
      unsigned slot,
      motion path,
      unsigned taps,
      auto prepare
  ) noexcept {
    const bool separate = output != table_output::all;
    if (owner != &waves || split != separate) {
      full = {};
      primary = {};
      group = {};
      owner = &waves;
      split = separate;
    }

    const auto& detail = waves.storage().selected;
    const auto& level = selected ? detail : waves.bands().back();
    const unsigned width = level.length + 2 * wavetable::guard;
    // both narrow paths must stay valid for the whole read. place them
    // first and use the remaining space for complete periods.
    const auto reserved = split ? slots * (detail.length + 2 * wavetable::guard) : 0;
    const bool moved = output == table_output::group;
    const auto first = selected ? (moved ? reserved : 0) : 2 * reserved;
    const auto start = first + slot * width;
    if (slot >= slots || path.frames > quantum || (start + width) * quantum > samples.size()) {
      return {};
    }

    auto& lanes = selected ? (moved ? group : primary) : full;
    auto& entry = lanes[slot];
    auto* data = samples.data() + start * quantum;
    if (entry.last != path) {
      // previous demand predicts cost. reuse always requires an exact match.
      entry.ready = entry.uses * taps >= level.length + level.length / 3;
      entry.last = path;
      entry.uses = 0;
      if (entry.ready) {
        prepare(data, level, width);
      }
    }
    ++entry.uses;
    return entry.ready ? period{data, width} : period{};
  }
};

} // namespace knf::dsp
