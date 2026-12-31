#pragma once

#include "knf/dsp/effects/dispersion.hpp"
#include "knf/dsp/effects/effect.hpp"
#include "knf/dsp/effects/loop_drive.hpp"
#include "knf/dsp/effects/loop_limiter.hpp"
#include "knf/dsp/effects/tuned_delay.hpp"

#include <optional>
#include <utility>

namespace knf::dsp {

using comb_line = tuned_delay<module_kind::comb, 10>;

// the loop gain controls duration, including the loss at the first resonance.
struct comb_decay {
  double period, gain, retention;

  comb_decay(double pitch, double feedback, double damp) noexcept;

  comb_decay(double pitch, const control_values& m) noexcept
      : comb_decay(m.even() ? m.tune() : pitch, m.feedback(), m.damp()) {}

  double milliseconds() const noexcept;
  double feedback_for(double ms) const noexcept;
};

struct loop_tuning {
  double period{}, loop{}, pole{}, feedback{};

  bool operator==(const loop_tuning&) const = default;
  void damp(double retention) noexcept;

  double ring_period() const noexcept {
    return feedback < 0 ? 2 * period : period;
  }
};

// the two reads are the pickup and the signal going back into the delays.
struct comb_path {
  delay_tap<comb_line::width> loop;
  loop_limiter limit{8};

  struct memory {
    double low{}, peak{};
    std::array<double, 4> power{};

    double saturate(loop_drive drive, delay_history tape, double delay, double wave) noexcept {
      const double loss = drive.loss(tape, delay, power.back());
      if (!loss) {
        return wave;
      }
      peak = std::max(peak, loss);
      return wave / std::sqrt(1 + loss);
    }

    void settle() noexcept;
  };

  void set(const loop_tuning&) noexcept;
  void follow(loop_tuning&, const loop_tuning& target, double amount) noexcept;
  double advance(loop_tuning&, const loop_tuning& target, double amount) noexcept;

  double feedback(const loop_tuning& t, memory& state, double wave) const noexcept {
    state.low += (1 - t.pole) * (wave - state.low);
    return t.feedback * limit.apply(state.low, state.power);
  }

  using complex = std::complex<double>;
  std::pair<complex, complex> response(
      const loop_tuning&, double angle, complex z
  ) const noexcept;
};

struct comb_tuning : loop_tuning {
  loop_drive drive;
  double spacing{}, tap{}, mix{};
  double stretch{}, slew{}, lag{};
  bool prime{};

  comb_tuning() = default;
  comb_tuning(const control_values&, double key, double rate) noexcept;

  bool operator==(const comb_tuning&) const = default;
  double decay_ms(double rate) const noexcept;

  bool moving() const noexcept {
    return prime || slew || lag;
  }
};

struct comb_sample {
  double wet;
  double heard{wet};
};

using comb_dispersion = disperser<2>;

class comb_filter {
  comb_path path;
  comb_dispersion scatter;
  double motion_gain{1};
  delay_tap<comb_line::width> early;
  comb_tuning current;

  double delay() const noexcept {
    return scatter.active() ? current.loop + current.slew - comb_dispersion::sections
                            : current.loop;
  }

  void retune() noexcept;
  void bend(const comb_tuning& target, double amount) noexcept;

  struct channel : comb_path::memory {
    comb_dispersion::memory waves{};
    void settle() noexcept;
  };

public:
  using memory = std::array<channel, 1>;

  const comb_tuning& tuning() const noexcept {
    return current;
  }

  explicit comb_filter(const comb_tuning&) noexcept;
  void follow(const comb_tuning& target, double amount) noexcept;
  comb_sample process(
      memory&, comb_line&, unsigned side, double input, unsigned outlet
  ) const noexcept;
  std::complex<double> response(double cycles) const noexcept;

  // feedback half-turns for the plot, in cycles/sample. the first
  // resonance is 2 for a positive return and 1 for a negative one.
  // zero is dc. return .5 for nyquist and all higher crossings.
  double tooth(unsigned half_turn) const noexcept;
};

// a channel that widens mid-note reads the same shared past across
// every path. only the model decides what to write back to the lines.
template <class Filter, class Delay> class comb_voice {
  Delay delay;
  std::array<typename Filter::memory, 2> sides{};
  std::optional<Filter> filter;

protected:
  const auto& render(const auto& target, double rate, const effect_block& block) noexcept {
    if (delay.start(rate)) {
      filter.emplace(target);
      sides = {};
    }
    const bool stereo = block.audio.size() > 1;
    if (stereo && delay.shared()) {
      sides[1] = sides[0];
    }

    const auto& t = filter->tuning();
    const auto smooth = t == target ? 0. : 1 - std::exp(-1 / (.003 * rate));
    for (unsigned i = 0; i < block.frames; ++i) {
      if (smooth) {
        filter->follow(target, smooth);
      }
      for (unsigned ch = 0; ch < block.audio.size(); ++ch) {
        auto& sample = (*block.audio[ch])[i];
        const auto output = filter->process(sides[ch], delay, ch, sample, block.probe.outlet);
        sample = float(sample + t.mix * (output.wet - sample));
        if (block.probe.outlet) {
          (*block.probe.tap[ch])[i] = float(output.heard);
        }
      }
      delay.advance(stereo);
    }

    for (auto& side : sides) {
      for (auto& line : side) {
        line.settle();
      }
    }
    return t;
  }

public:
  double tail_ms{};

  double take_drive() noexcept {
    double loss = 0;
    for (auto& side : sides) {
      for (auto& line : side) {
        loss = std::max(loss, std::exchange(line.peak, 0.));
      }
    }
    return loss;
  }

  void reset() noexcept {
    delay.reset();
    sides = {};
    tail_ms = 0;
  }
};

class comb_state : public comb_voice<comb_filter, comb_line> {
public:
  void run(const control_values&, double key, double rate, const effect_block&) noexcept;
};

} // namespace knf::dsp
