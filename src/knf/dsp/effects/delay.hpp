#pragma once

#include "knf/dsp/effects/feedback.hpp"
#include "knf/dsp/effects/pitch_shift.hpp"
#include "knf/patch/module.hpp"

#include <memory>

namespace knf::dsp {

// Only the end of a trip feeds the next trip. The other heads listen
// at fractions of that distance, independently in the two channels.
struct delay_taps {
  static constexpr unsigned count = std::size(catalog::echo_taps);
  static constexpr unsigned end = count - 1;

  double left, right, feedback, width;
  std::array<double, count> positions{};
  std::array<stereo_position, count> levels{};

  delay_taps(const control_values&, double bpm) noexcept;
  sample_pair send(sample_pair x) const noexcept;
};

class delay {
  struct cursor {
    double samples{}, next{}, blend{}, increment{}, level{};
    double distance(double target) const noexcept;
  };

  struct line {
    std::unique_ptr<float[]> history;
    std::array<cursor, delay_taps::count> heads{};
    unsigned loop{};

    line();
    double read(double delay, unsigned head, unsigned filled, unsigned size) const noexcept;
    double peek(
        unsigned tap, double lead, unsigned head, unsigned filled, unsigned size
    ) const noexcept;
    double follow(
        unsigned tap,
        double target,
        double step,
        double tone,
        unsigned head,
        unsigned filled,
        unsigned size
    ) noexcept;
  };

  line left, right;
  std::array<tap_pitch, delay_taps::count> listeners;
  std::array<stereo_position, delay_taps::count> levels{};
  double after{};
  unsigned head{}, filled{};
  feedback_guard guard;
  feedback_hold hold;
  tap_meter meter;

public:
  tap_meter take_meter() noexcept;
  void freeze(bool down) noexcept;

  bool frozen() const noexcept {
    return hold.down;
  }

  std::array<unsigned, 2> loop_frames() const noexcept {
    return {left.loop, right.loop};
  }

  void reset() noexcept;
  void run(
      const control_values&,
      double rate,
      double bpm,
      stereo_block,
      feedback_path* path = nullptr,
      unsigned outlet = 0
  ) noexcept;
};

} // namespace knf::dsp
