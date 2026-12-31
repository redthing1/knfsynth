#pragma once

#include "knf/dsp/effects/loop_limiter.hpp"
#include "knf/dsp/effects/tuned_delay.hpp"

#include <optional>

namespace knf::dsp {

struct effect_block;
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

struct comb_tuning {
  double period{}, loop{}, pole{}, feedback{}, spacing{}, tap{}, mix{};

  comb_tuning() = default;
  comb_tuning(const control_values&, double key, double rate) noexcept;

  bool operator==(const comb_tuning&) const = default;

  double ring_period() const noexcept {
    return feedback < 0 ? 2 * period : period;
  }

  double decay_ms(double rate) const noexcept;
};

// the plot uses the same fractional reads as the audio loop.
class comb_filter {
  delay_tap<comb_line::width> loop, early;
  loop_limiter limit;
  comb_tuning current;

public:
  struct memory {
    double low{};
    std::array<double, 4> power{};

    void settle() noexcept;
  };

  const comb_tuning& tuning() const noexcept {
    return current;
  }

  explicit comb_filter(const comb_tuning&) noexcept;
  void follow(const comb_tuning& target, double amount) noexcept;
  double process(memory&, delay_history, double input) const noexcept;
  std::complex<double> response(double cycles) const noexcept;
};

class comb_state {
  comb_line line;
  std::array<comb_filter::memory, 2> sides{};
  std::optional<comb_filter> filter;

public:
  double tail_ms{};
  void reset() noexcept;
  void run(const control_values&, double key, double rate, const effect_block&) noexcept;
};

} // namespace knf::dsp
