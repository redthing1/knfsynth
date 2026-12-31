#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/effects/halfband.hpp"
#include "knf/patch/catalog.hpp"

#include <span>
#include <vector>

namespace knf::dsp {

inline constexpr double filter_exchange_seconds = .006;

inline bool uses_resonant_circuit(module_kind kind) noexcept {
  return is_ringing_filter(kind) || kind == module_kind::rise;
}

inline bool uses_converter(module_kind kind) noexcept {
  return uses_resonant_circuit(kind) || kind == module_kind::drive ||
         kind == module_kind::ladder;
}

inline bool uses_converter(const control_values& m, bool driven) noexcept {
  const bool svf = driven && m.kind() == module_kind::filter && m.fm() != 0;
  return (uses_converter(m.kind()) || svf) && m.mix() > 0;
}

inline bool needs_alignment(const control_values& m, bool driven) noexcept {
  return uses_converter(m, driven) && m.on();
}

// a graph edit starts on the old sample. a knob move starts one step
// toward the target. both sides of the join use the same clock.
struct converter_fade : converter_blend {
  bool exchanging{};

  void inherit() noexcept {
    if (amount == 0 || amount == 1) {
      exchanging = true;
    }
  }

  bool begin(bool active) noexcept {
    if (amount < 0) {
      amount = active;
    }
    if (amount == active) {
      exchanging = false;
    }
    return active || amount > 0;
  }

  double next(bool active, double rate) noexcept {
    if (amount == active) {
      return amount;
    }
    if (!exchanging) {
      return approach(active, signal::switch_step(rate));
    }

    const double old = amount;
    exchanging = approach(active, 1 / (filter_exchange_seconds * rate)) != active;
    return old;
  }
};

// a fixed delay can line up one frequency while cancelling another.
// match only the converter, leaving each circuit's phase intact.
class phase_match {
  struct stage;
  unsigned size{};
  std::vector<stage> lines;

  std::span<stage> line(unsigned slot) noexcept;

public:
  phase_match();
  ~phase_match();
  phase_match(phase_match&&) noexcept;
  phase_match& operator=(phase_match&&) noexcept;

  bool empty() const noexcept {
    return size == 0;
  }

  void prepare(unsigned depth, unsigned voices);
  void reset(unsigned slot) noexcept;
  void widen(unsigned slot) noexcept;
  void inherit(unsigned slot, const phase_match& old) noexcept;
  void apply(
      unsigned slot,
      unsigned depth,
      std::span<sample_block* const> audio,
      unsigned frames,
      double rate
  ) noexcept;
};

} // namespace knf::dsp
