#pragma once

#include "knf/dsp/sources/oscillator.hpp"
#include "knf/dsp/sources/playback.hpp"

namespace knf::dsp {

struct table_heads {
  struct group_head {
    oscillator_bank::heads positions{};
    table_path path{};
    double clock{}, level{-1};
  };

  table_path main{};
  group_head group{};
};

// one slice of audio. every read shares the edit fade and input modulation.
class table_reader {
  const render_slice& time;
  const source_input* input;
  const drawing_data* older{};
  ramp fade{};

  void move(
      oscillator_bank&, module_view, source_output&, table_step, table_output
  ) const noexcept;
  void scan(
      oscillator_bank&, module_view, source_output&, table_path&, table_output
  ) const noexcept;

public:
  table_reader(const render_slice& slice, const source_input* modulation) noexcept
      : time(slice), input(modulation) {}

  void fade_from(const drawing_data&, double& amount) noexcept;

  void frame(
      oscillator_bank&,
      module_view,
      source_output&,
      table_output = table_output::all,
      double travel = 0
  ) const noexcept;

  void render(
      table_heads&, oscillator_bank&, module_view, source_output&, bool split = false
  ) const noexcept;
};

} // namespace knf::dsp
