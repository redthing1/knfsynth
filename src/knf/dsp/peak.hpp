#pragma once

#include "knf/dsp/ramp.hpp"
#include "knf/patch/catalog.hpp"

namespace knf::dsp {

// the same reflection coefficients drive the sound and the plotted response.
struct peak_response {
  double centre{}, turn{}, width{}, spread{}, amount{}, share{};

  peak_response() = default;
  peak_response(double frequency, double bandwidth) noexcept;
  peak_response(double fundamental, double ratio, double bandwidth, double gain) noexcept;
  peak_response(const control_values&, double fundamental) noexcept;
  double decibels(double normalized_frequency) const noexcept;
  double band_gain(double normalized_frequency) const noexcept;

private:
  double fraction(double frequency) const noexcept;
};

struct peak_memory {
  double outer{}, inner{};

  float step(float input, const peak_response&, float* band = nullptr) noexcept;
};

class peak_sweep {
  ramp centre, turn, width, spread, amount, share;

public:
  peak_sweep(
      peak_response& current, const peak_response& target, unsigned frames, unsigned remaining
  ) noexcept;

  peak_response operator()(unsigned i) const noexcept {
    peak_response p;
    p.centre = centre(i);
    p.turn = turn(i);
    p.width = width(i);
    p.spread = spread(i);
    p.amount = amount(i);
    p.share = share(i);
    return p;
  }
};

} // namespace knf::dsp
