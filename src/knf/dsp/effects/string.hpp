#pragma once

#include "knf/dsp/effects/dispersion.hpp"
#include "knf/patch/catalog.hpp"

#include <array>
#include <memory>
#include <span>

namespace knf::dsp {

struct string_partial {
  double frequency{}, strength{}, decay_ms{};
};

// unforced resonance and pick response. partial numbers start at one.
struct string_tuning {
  double period{}, phase{}, radius{}, feedback{}, pick{}, mix{};
  double dispersion{}, lag{};

  string_tuning() = default;
  string_tuning(const control_values&, double key, double rate) noexcept;

  bool operator==(const string_tuning&) const = default;

  bool dispersive() const noexcept {
    return dispersion > 0 || lag != 0;
  }

  string_partial partial(unsigned number, double rate) const noexcept;
};

class string_state {
  struct channel {
    double low{};
    std::array<double, 4> band{}, power{};
    dispersion_filter::memory scatter{};
  };

  std::array<channel, 2> sides{};
  std::unique_ptr<float[]> line;
  unsigned size{}, head{}, filled{}, separate{};
  string_tuning current;

public:
  double tail_ms{};
  string_state();
  void reset() noexcept;
  void run(
      const control_values&,
      double key,
      double rate,
      std::span<float> left,
      std::span<float> right = {}
  ) noexcept;
};

} // namespace knf::dsp
