#pragma once

#include "check.hpp"
#include "knf/player/instrument.hpp"

#include <algorithm>
#include <array>
#include <cmath>

namespace fixture {

struct block {
  std::array<float, 128> left{}, right{};

  void render(knf::player::instrument& player) {
    player.render(left, right);
    for (unsigned i = 0; i < left.size(); ++i) {
      CHECK(std::isfinite(left[i]) && std::isfinite(right[i]));
    }
  }

  bool silent() const {
    const auto zero = [](float x) { return x == 0; };
    return std::all_of(left.begin(), left.end(), zero) &&
           std::all_of(right.begin(), right.end(), zero);
  }

  bool operator==(const block&) const = default;
};

} // namespace fixture
