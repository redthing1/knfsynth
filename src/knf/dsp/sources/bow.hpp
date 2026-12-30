#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/sources/slice.hpp"
#include "knf/patch/module.hpp"

namespace knf::dsp {

struct bow_stroke {
  double speed{}, pressure{}, point{}, damping{}, reflection{};

  static double frequency(const control_values&, double reference, double rate) noexcept;

  bow_stroke() = default;
  bow_stroke(const control_values&, double hz) noexcept;
};

// both halves of the string run on the same clock, one turn per played period.
class bowed_string {
  static constexpr unsigned taps = 12;

public:
  static constexpr unsigned period = 128;

  struct sample {
    double bridge, grip;
  };

  sample advance(const bow_stroke&) noexcept;

private:
  struct half {
    std::array<float, period + taps - 1> wave{};

    void write(unsigned head, double outgoing) noexcept;
  };

  half bridge, neck;
  unsigned head{}, distance{}, start{};
  std::array<float, taps> weight{};
  double point{}, damping{};

  void place(double position, double loss) noexcept;
};

// write each contact at the string's rate and read the bridge at the host rate.
class bow_output {
public:
  static constexpr unsigned taps = 24;
  void advance(double step) noexcept;
  void add(double value, double age) noexcept;
  double read() const noexcept;

private:
  std::array<float, 2 * taps> window{};
  double phase{};
  double scale{};
};

class bow_source {
  bowed_string string;
  bow_output output;
  bow_stroke hand;
  double step{}, phase{}, mean{}, grip{};
  std::array<float, bowed_string::period> contact{};
  unsigned head{};

public:
  double render(const control_values&, const render_slice&, sample_block&) noexcept;
};

} // namespace knf::dsp
