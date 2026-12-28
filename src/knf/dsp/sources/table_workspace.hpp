#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/sources/oscillator.hpp"
#include "knf/patch/cycle_kernel.hpp"

namespace knf::dsp {

// different keys can traverse the same short period at different pitches.
// one workspace serves the whole program, independent of the voice count.
struct table_workspace {
  // two pitches, two phases and their opposite half turns.
  static constexpr unsigned width = 2 * 2 * 2 * cycle_kernel::size;

  struct motion {
    const wavetable* waves;
    double x, dx, y, dy, odd, delta;
    unsigned frames;

    bool operator==(const motion&) const = default;
  };

  struct lane {
    motion last{};
    unsigned uses{};
    bool ready{};
    std::array<float, quantum * width> samples;

    const float* read(motion path, unsigned taps, unsigned count, auto prepare) noexcept {
      if (last != path) {
        // previous demand predicts whether preparing a row will pay off.
        // sharing itself always requires an exact trajectory match.
        ready = last.waves == path.waves && uses * taps >= 2 * count;
        last = path;
        uses = 0;
        if (ready) {
          prepare(samples.data());
        }
      }
      ++uses;
      return ready ? samples.data() : nullptr;
    }
  };

  static constexpr auto slots = std::tuple_size_v<oscillator_bank::heads>;
  std::array<lane, slots> primary, group;

  void clear() noexcept {
    for (unsigned i = 0; i < slots; ++i) {
      primary[i].last = {};
      group[i].last = {};
    }
  }
};

} // namespace knf::dsp
