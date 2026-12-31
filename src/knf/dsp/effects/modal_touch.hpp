#pragma once

#include "knf/patch/catalog.hpp"

namespace knf::dsp {

// the map is attached to the modes, even if the player retunes individual rings.
enum class surface { string, plate, drum, bell };

double contact_weight(surface, unsigned mode, double position, double width) noexcept;

struct modal_strike {
  double position{}, width{};
  strike_map map{};

  double drive(surface, unsigned mode) const noexcept;
  bool operator==(const modal_strike&) const = default;
};

struct modal_touch {
  double loss{}, position{}, width{};
  bool uniform{};

  static modal_touch point(double pressure, double position, double width) noexcept;
  static modal_touch felt(double pressure) noexcept;
  double rate(surface, unsigned mode) const noexcept;
  bool operator==(const modal_touch&) const = default;
};

} // namespace knf::dsp
