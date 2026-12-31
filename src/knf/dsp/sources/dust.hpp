#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/sources/slice.hpp"
#include "knf/dsp/trigger.hpp"
#include "knf/patch/module.hpp"

namespace knf::dsp {

struct dust_impact {
  double strength;
  double gap; // in mean periods

  static dust_impact at(const control_values&, unsigned index) noexcept;
};

class dust_source {
  unsigned next{};
  double remaining{}, gap{1};
  double a{}, b{}, c{}, d{};

public:
  double render(
      const control_values&, const render_slice&, sample_block&, trigger_events* = nullptr
  ) noexcept;
};

} // namespace knf::dsp
