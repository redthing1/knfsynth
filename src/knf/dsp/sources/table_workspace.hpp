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
    bool shared{};
    unsigned first{}, end{};

    bool ready() const noexcept {
      return end != 0;
    }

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
      if (start < first || start > end || stop > first + stride) {
        first = end = start;
      }

      for (const auto& level : levels) {
        const auto offset = level.offset - wavetable::guard;
        if (offset >= end) {
          prepare(data + (offset - first), level, stride);
          end = level.offset + level.length + wavetable::guard;
        }
      }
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
  bool split{};
  unsigned members{slots}, full_width{};
  unsigned keys_left{1};

  // detuned clocks can follow the same warp and delay. match the
  // actual ramps after pitch limiting, independent of scan position.
  template <class Motion, class Value> struct curve {
    Motion last{};
    unsigned count{};
    std::array<Value, quantum> points;

    const Value* read(const Motion& motion, unsigned frames, auto evaluate) noexcept {
      if (last != motion || count < frames) {
        last = motion;
        count = frames;
        for (unsigned i = 0; i < frames; ++i) {
          points[i] = evaluate(i);
        }
      }
      return points.data();
    }
  };

  curve<warp_motion, table_warp::coefficients> bends;
  curve<comb_motion, double> delays;

  void clear() noexcept {
    owner = nullptr;
  }

  static void discard(std::array<lane, slots>& rows) noexcept {
    for (auto& row : rows) {
      row.first = row.end = 0;
    }
  }

  void set_members(unsigned count) noexcept {
    if (members != count) {
      members = count;
      discard(full);
      discard(primary);
      discard(group);
    }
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

    // reserve both selected periods first. a short stack can spend the
    // rest on a longer strip of adjacent pitch bands for each member.
    const auto& layout = waves.storage();
    const auto& level = selected ? layout.selected : waves.bands().back();
    const unsigned reserved =
        split ? members * (layout.selected.length + 2 * wavetable::guard) : 0;
    const bool moved = output == table_output::group;
    const unsigned first = selected ? (moved ? reserved : 0) : 2 * reserved;
    const unsigned budget = samples.size() / quantum;
    if (slot >= members || members > slots || path.frames > quantum || first >= budget) {
      return {};
    }

    unsigned width = level.length + 2 * wavetable::guard;
    const bool projected = !demand.levels.empty();
    if constexpr (!selected) {
      const unsigned available = (budget - first) / members;
      const unsigned minimum = projected ? 2 * base_width : width;
      width = std::min(layout.primary, std::max(minimum, available));

      // direct and projected reads share the strip whenever the stride
      // survives the switch. otherwise keep only the two selected periods.
      if (width != full_width) {
        discard(full);
        full_width = width;
      }
    }
    const unsigned start = first + slot * width;
    if (start + width > budget) {
      return {};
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

    if (!projected) {
      const bool ready = entry.end == level.offset + level.length + wavetable::guard;
      if (!ready && keys_left * demand.taps_per_key < level.length + level.length / 3) {
        return {};
      }
      demand.levels = {&level, 1};
    }
    return entry.hold(demand.levels, data, width, prepare);
  }
};

} // namespace knf::dsp
