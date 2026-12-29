#pragma once

#include "knf/dsp/sources/slice.hpp"
#include "knf/patch/catalog.hpp"

namespace knf::dsp {

struct source_output;

// one moving band in multiples of the oscillator's pitch. the same
// reflection coefficients define the sound and the editor's gain curve.
struct peak_response {
  double centre{}, turn{}, width{}, spread{}, amount{}, share{};

  peak_response() = default;
  peak_response(double fundamental, double ratio, double bandwidth, double gain) noexcept;
  peak_response(const control_values&, double fundamental) noexcept;
  double decibels(double normalized_frequency) const noexcept;
  double band_gain(double normalized_frequency) const noexcept;

private:
  double fraction(double frequency) const noexcept;
};

// a wavetable's existing group receives the same EQ as the full sound.
// a source with a peak outlet splits the filtered band from the remainder.
enum class peak_route { full, group, band, probe };

class source_peak {
  struct memory {
    double outer{}, inner{};

    float step(float input, const peak_response&, float* band = nullptr) noexcept;
  };

  memory main, side, group, group_side;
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
