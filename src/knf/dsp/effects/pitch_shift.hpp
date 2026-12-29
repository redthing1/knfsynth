#pragma once

#include "knf/dsp/effects/stereo.hpp"
#include "knf/dsp/follower.hpp"
#include "knf/dsp/random.hpp"

#include <memory>

namespace knf::dsp {

// Two overlapping readers share one stereo offset. The caller chooses
// where a slice starts relative to the sound's intended arrival.
class pitch_slices {
  struct frame {
    float left, right;
  };

  struct head {
    double age{}, step{}, band{};
  };

  struct {
    unsigned tick{}, filled{}, elapsed{}, overlap{}, next{};
    head fading, rising;
  } state;

  unsigned capacity;
  std::unique_ptr<frame[]> history;

  frame past(unsigned age) const noexcept;
  sample_pair sample(head&) const noexcept;
  double match(double age, unsigned radius, double rate) const noexcept;

public:
  explicit pitch_slices(double seconds);

  void reset() noexcept {
    state = {};
  }

  unsigned filled() const noexcept {
    return state.filled;
  }

  bool ready() const noexcept {
    return state.elapsed == state.overlap;
  }

  void push(sample_pair x) noexcept;
  void launch(
      double rate, unsigned hop, double ratio, double lead, double blur = 0, double scatter = 0
  ) noexcept;
  sample_pair next() noexcept;
};

// The unshifted attack is heard at the tap. A second read a little
// ahead of it gives the shifter the surrounding body of the sound.
class tap_pitch {
  static constexpr double hop = .008;
  static constexpr double lead = .037;
  // At +24 st the head starts three hops behind centre. The match
  // needs another 11 ms either side and 8 ms of waveform to compare.
  pitch_slices slices{lead + 3 * hop + .011 + .008};
  follower direct, ahead;
  sample_pair low{};
  double mix{}, interval{};

public:
  void reset() noexcept;
  void set(double semitones, double rate) noexcept;

  bool active() const noexcept {
    return interval || slices.filled();
  }

  static double lookahead(double rate) noexcept {
    return std::round(lead * rate);
  }

  sample_pair process(
      sample_pair plain,
      sample_pair early,
      double advance,
      double rate,
      double tone,
      double fade
  ) noexcept;
};

class pitch_shift {
  pitch_slices slices;
  noise_random random;
  stereo_levels mix;

public:
  pitch_shift();

  void reset() noexcept {
    slices.reset();
    random = {};
    mix = {};
  }

  void run(const control_values&, double rate, stereo_block) noexcept;
};

} // namespace knf::dsp
