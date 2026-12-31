#pragma once

#include "knf/patch/cycle_kernel.hpp"

#include <array>
#include <cstddef>

namespace knf::dsp {

// live reads pair different phases at one point in the drawing. when several
// keys share a scan, reuse the same coefficients across consecutive points.
template <std::size_t frames> struct table_blend {
  std::array<double, frames> lower, upper, across;

  template <bool selected, std::size_t n>
#if defined(NDEBUG) && __has_cpp_attribute(gnu::always_inline)
  [[gnu::always_inline]]
#endif
  std::array<cycle_windows<n>, frames> windows(
      const wavetable::interval& from,
      const wavetable::interval& to,
      std::array<unsigned, n> offset
  ) const noexcept {
    auto result = read<selected>(from, offset, lower);
    // a batch starting on one row stays on it until the next interval.
    if (across.front()) {
      const auto other = read<selected>(to, offset, upper);
      for (unsigned i = 0; i < frames; ++i) {
        result[i] = result[i].mix(other[i], float(across[i]));
      }
    }
    return result;
  }

private:
  template <bool selected, std::size_t n>
#if defined(NDEBUG) && __has_cpp_attribute(gnu::always_inline)
  [[gnu::always_inline]]
#endif
  static std::array<cycle_windows<n>, frames> read(
      const wavetable::interval& span,
      std::array<unsigned, n> offset,
      const std::array<double, frames>& mix
  ) noexcept {
    using window = cycle_windows<n>;
    using batch = std::array<window, frames>;
    const auto first = window::load(span.first, offset);
    batch result;
    // an isolated read can land on the left endpoint of a moving interval.
    if (frames == 1 ? !mix.front() : !span.second) {
      result.fill(first);
      return result;
    }

    const auto second = window::load(span.second, offset);
    for (unsigned i = 0; i < frames; ++i) {
      result[i] = first.mix(second, float(mix[i]));
    }
    if (!span.correction) {
      return result;
    }

    // evaluate the same polynomial at every point before loading the next term.
    std::array<float, frames> x;
    for (unsigned i = 0; i < frames; ++i) {
      x[i] = float(1 - 2 * mix[i]);
    }

    const auto& curve = *span.correction;
    const auto* start = curve.data.data();
    batch value;
    value.fill(window::load(start, offset));

    if (!curve.tail.empty()) {
      const auto* compressed = curve.tail.data();
      batch tail;
      tail.fill(window::unpack(compressed, offset));
      constexpr auto count = wavetable::residual::terms - wavetable::residual::keep;
      for (unsigned k = 1; k < count; ++k) {
        const auto j = k * curve.stride;
        if (j >= curve.tail.size()) {
          break;
        }
        const auto term = window::unpack(compressed + j, offset);
        for (unsigned i = 0; i < frames; ++i) {
          tail[i] = term.add(tail[i], x[i] * wavetable::residual::ratio);
        }
      }
      const float gain = selected ? curve.group_scale : curve.scale;
      for (unsigned i = 0; i < frames; ++i) {
        value[i] = value[i].add(tail[i], x[i] * gain);
      }
    }

    for (unsigned k = 1; k < wavetable::residual::keep; ++k) {
      const unsigned j = k * curve.stride;
      if (j >= curve.data.size()) {
        break;
      }
      const auto term = window::load(start + j, offset);
      for (unsigned i = 0; i < frames; ++i) {
        value[i] = term.add(value[i], x[i]);
      }
    }

    for (unsigned i = 0; i < frames; ++i) {
      result[i] = result[i].add(value[i], 1 - x[i] * x[i]);
    }
    return result;
  }
};

} // namespace knf::dsp
