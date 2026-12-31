#pragma once

#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/voice.hpp"

namespace knf::dsp {

// a sync window creates one extra sideband. read the same oscillator
// halfway through the interval, before or after the fractional crossing.
struct sync_midpoints {
  std::array<phase_sample, quantum> phase;
  std::array<double, quantum> bass;
  sample_block audio, detail;
};

struct phase_clock {
  const source_input* input;
  std::array<double, quantum>& wrap;
  ramp offset;
  double step, side_rate;
  sync_jump* events{};
  sync_clock* clock{};
  sync_midpoints* middle{};
  double sub_rate{step * .5};

  void reset(
      unsigned i,
      double& main,
      double& side,
      double* sub,
      double rate,
      double other_rate,
      double turn
  ) const noexcept {
    // width adds a second clock. a reset pulls both towards their note
    // origins, even when the detuned voice is temporarily inaudible.
    const auto& impulse = input->sync[i];
    const phase_reset primary(main, rate, impulse);
    const phase_reset pair(side, other_rate, impulse, .13);
    const auto bass = sub ? phase_reset(*sub, sub_rate, impulse) : phase_reset{};
    if (events) {
      // the phase control and scatter continue across each crossing.
      const double at = turn + (1 - impulse.remaining) * offset.step;
      const double scale = middle ? .5 : 1.;
      events[i] = {
          primary,
          pair,
          bass,
          at,
          (rate + offset.step) * scale,
          (other_rate + offset.step) * scale
      };
    }
    wrap[i] = primary.wrap;
  }

  double weight(unsigned i) const noexcept {
    return input && !events ? input->ring[i] : 1.;
  }

  double phase_offset(unsigned i) const noexcept {
    const double start = offset(i);
    return input ? input->phase[i] + start : start;
  }

  template <bool modulated = true>
#if defined(NDEBUG) && !defined(__clang__) && __has_cpp_attribute(gnu::always_inline)
  [[gnu::always_inline]]
#endif
  phase_sample tick(
      unsigned i, double& main, double& side, bool report, double* sub = nullptr
  ) const noexcept {
    const double turn = modulated ? phase_offset(i) : offset.start;
    const phase_sample sample{
        signal::fraction(main + turn), side + turn, modulated ? weight(i) : 1.
    };

    // both tones follow the same linear deviation. the sub is independent.
    const double deviation = modulated && input ? input->frequency[i] : 0.;
    const double rate = step + deviation;
    const double other_rate = side_rate + deviation;
    if (report && clock) {
      clock->phase[i] = float(main);
      clock->step[i] = float(rate);
    }

    if (modulated && middle) {
      middle->phase[i] = {
          signal::fraction(sample.main + .5 * (rate + offset.step)),
          sample.side + .5 * (other_rate + offset.step),
          1
      };
      if (sub) {
        middle->bass[i] = signal::fraction(*sub + .5 * sub_rate);
      }
    }

    if (modulated && input && input->sync[i].active()) [[unlikely]] {
      reset(i, main, side, sub, rate, other_rate, turn);
      if (middle && input->sync[i].remaining >= .5) {
        const auto& jump = events[i];
        auto& point = middle->phase[i];
        point.main = signal::fraction(point.main + jump.main.after - jump.main.before);
        point.side += jump.side.after - jump.side.before;
        if (sub) {
          middle->bass[i] += jump.bass.after - jump.bass.before;
        }
      }
    } else {
      side = signal::fraction(side + other_rate);
      if (sub) {
        *sub = signal::fraction(*sub + sub_rate);
      }
      if (report) {
        wrap[i] = advance_phase(main, rate);
      } else {
        main = signal::fraction(main + rate);
      }
    }
    return sample;
  }
};

} // namespace knf::dsp
