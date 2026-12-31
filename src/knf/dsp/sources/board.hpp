#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/effects/string.hpp"
#include "knf/dsp/sources/slice.hpp"

namespace knf::dsp {

struct source_input;
struct source_output;
struct board_voice;

// The strings keep ringing with every key up. Each finger can listen
// at a different position without striking the bank again.
class soundboard {
  friend struct board_voice;
  static constexpr unsigned count = 24;

  struct wire {
    string_state string;
    stereo output{};
  };

  std::array<wire, count> wires;
  unsigned remaining{};
  bool wide{}, awake{};

public:
  // The first row shows the stored vibration, the second the selected pickups.
  static constexpr unsigned readings = 2 * count;
  std::array<double, readings> peaks{};
  void reset() noexcept;
  void excite(const control_values&, const stereo&, double rate, unsigned frames) noexcept;
};

struct board_voice {
  double mic{-1.};

  double render(
      const control_values&, const render_slice&, const source_input*, source_output&
  ) noexcept;
};

} // namespace knf::dsp
