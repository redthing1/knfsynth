#pragma once

#include "knf/patch/catalog.hpp"

#include <array>
#include <memory>

namespace knf::dsp {

struct effect_block;

struct wire_position {
  double hz, gap_db;

  wire_position(const control_values&, unsigned index) noexcept;
};

struct snare_meter {
  double head{}, wires{};
  std::array<double, limits::strands> contact{};
};

class snare_state {
  struct bed;
  std::unique_ptr<bed> state;

public:
  double tail_ms{};

  snare_state();
  ~snare_state();
  snare_state(snare_state&&) noexcept;
  snare_state& operator=(snare_state&&) noexcept;
  void reset() noexcept;
  void run(const control_values&, double rate, const effect_block&) noexcept;
  snare_meter take_meter() noexcept;
};

} // namespace knf::dsp
