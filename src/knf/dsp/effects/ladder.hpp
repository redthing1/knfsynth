#pragma once

#include "knf/dsp/effects/ladder_bass.hpp"
#include "knf/dsp/effects/ladder_output.hpp"
#include "knf/dsp/effects/resonance.hpp"
#include "knf/patch/module.hpp"

#include <complex>

namespace knf::dsp {

template <std::size_t count> struct ladder_channel {
  oversampler_4x oversample;
  resonant_filter<count> circuit;
  double drive{}, inverse_drive{}, body{};

  void clear_tiny_values() noexcept {
    oversample.clear_tiny_values();
    clear_tiny(body);
  }
};

inline double ladder_feedback(const control_values& m, double onset) noexcept {
  return onset * std::pow(m.q() / catalog::resonance_onset, 1.35);
}

inline double ladder_drive(const control_values& m) noexcept {
  return .35 * signal::gain(m.push());
}

inline double ladder_gain(double trim, double feedback, double bass) noexcept {
  return trim * ladder_bass::gain(feedback, bass);
}

inline double ladder_gain(const control_values& m, double feedback) noexcept {
  return ladder_gain(signal::gain(m.trim()), feedback, m.bass());
}

// bass compensation depends on the instantaneous loop gain. a step
// here would amplify the previous charge before the cells can respond.
struct ladder_motion {
  filter_ramp<ramp_scale::linear> feedback, bass, output, focus;

  void set(const control_values& m, double loop, double rate) noexcept {
    feedback.set(loop, rate);
    bass.set(m.bass(), rate);
    output.set(m.poles(), rate);
    focus.set(ladder_bass::focus(m), rate);
  }

  void sleep() noexcept {
    feedback.sleep();
    bass.sleep();
    output.sleep();
    focus.sleep();
  }

  bool moving() const noexcept {
    return feedback.moving() || bass.moving() || output.moving() || focus.moving();
  }

  struct frame {
    double loop, gain, tap, balance;
  };

  frame next(double trim) noexcept {
    const double loop = feedback.next();
    return {
        loop,
        ladder_gain(trim, loop, bass.next()),
        output.next(),
        ladder_bass::gain(loop, focus.next())
    };
  }
};

// the buffered ladders close the loop at the fourth stage, even for shallower taps.
inline std::complex<double> ladder_transfer(
    double ratio, auto feedback, const ladder_output& tap
) noexcept {
  const auto pole = 1. / std::complex<double>{1., ratio};
  const auto second = pole * pole;
  const auto fourth = second * second;
  const auto output = tap.buffered(second, second * pole, fourth);
  return output / (1. + feedback * fourth);
}

struct cell_ladder_state : oversampled_filter {
  std::array<ladder_channel<4>, 2> sides{};
  ladder_motion motion;
  filter_ramp<ramp_scale::linear> cells;

  void sleep() noexcept {
    motion.sleep();
    cells.sleep();
  }
};

struct ladder_state : oversampled_filter {
  std::array<ladder_channel<4>, 2> sides{};
  ladder_motion motion;

  void run(
      const control_values&, cutoff_motion, filter_audio, double& peak, double rate
  ) noexcept;
};

std::complex<double> buffered_response(
    const control_values&, double frequency, double cutoff, double feedback
) noexcept;

std::complex<double> ladder_response(
    const control_values&, double normalized, double at
) noexcept;

} // namespace knf::dsp
