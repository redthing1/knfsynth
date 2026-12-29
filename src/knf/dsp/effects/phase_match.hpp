#pragma once

#include "knf/dsp/block.hpp"
#include "knf/patch/catalog.hpp"

#include <span>
#include <vector>

namespace knf::dsp {

inline constexpr double filter_exchange_seconds = .006;

inline bool uses_converter(module_kind kind) noexcept {
  return kind == module_kind::transistor || kind == module_kind::edge ||
         kind == module_kind::sweep || kind == module_kind::drive;
}

inline bool needs_alignment(const control_values& m) noexcept {
  return uses_converter(m.kind()) && m.on() && m.mix() > 0;
}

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
