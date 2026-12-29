#pragma once

#include "knf/dsp/sources/slice.hpp"
#include "knf/patch/catalog.hpp"

namespace knf::dsp {

struct source_output;

// one moving band in multiples of the oscillator's pitch. the same
// reflection coefficients define the sound and the editor's gain curve.
struct peak_response {
  double centre{}, turn{}, width{}, spread{}, amount{};

  peak_response() = default;
  peak_response(const control_values&, double fundamental) noexcept;
  double decibels(double normalized_frequency) const noexcept;
};

class source_peak {
  struct memory {
    double outer{}, inner{};

    float step(float input, const peak_response&) noexcept;
  };

  memory main, side, group, group_side;
  peak_response current;
  bool running{};

public:
  bool active() const noexcept {
    return running;
  }

  void render(
      const control_values&, const render_slice&, source_output&, bool split, bool fresh
  ) noexcept;
};

} // namespace knf::dsp
