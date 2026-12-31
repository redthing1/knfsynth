#pragma once

#include "knf/dsp/peak.hpp"
#include "knf/dsp/sources/slice.hpp"
#include "knf/patch/catalog.hpp"

namespace knf::dsp {

struct source_output;

// a wavetable's existing group receives the same EQ as the full sound.
// a source with a peak outlet splits the filtered band from the remainder.
enum class peak_route { full, group, band, probe };

class source_peak {
  peak_memory main, side, group, group_side;
  peak_response current;
  bool running{};

  void process(
      const peak_response&, const render_slice&, source_output&, peak_route, bool fresh
  ) noexcept;

public:
  bool active() const noexcept {
    return running;
  }

  void listen(
      const control_values&, const render_slice&, source_output&, double ratio
  ) noexcept;
  void render(
      const control_values&, const render_slice&, source_output&, peak_route, bool fresh
  ) noexcept;
};

} // namespace knf::dsp
