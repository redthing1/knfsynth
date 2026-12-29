#include "knf/dsp/effects/diffuser.hpp"

#include <bit>
#include <numeric>

namespace knf::dsp {
namespace {

// Unequal delays fan out into progressively finer reflections. Every
// stage projects onto a different stereo axis. At full density adjacent
// axes differ by 45 degrees, splitting each arrival into equal powers.
constexpr std::array weights{
    1019u,
    791u,
    646u,
    491u,
    417u,
    307u,
    263u,
    193u,
    152u,
    122u,
    91u,
    73u,
    51u,
    37u,
    28u,
    19u,
    13u
};
constexpr std::array directions{2, 3, 4, 3, 2, 1, 2, 1, 0, 1, 2, 3, 2, 3, 4, 3, 2};
static_assert(weights.size() == directions.size());
constexpr auto stages = unsigned(weights.size());
constexpr auto sum = std::accumulate(weights.begin(), weights.end(), 0u);
constexpr auto maximum =
    unsigned(port(module_kind::diffuser, "time")->maximum * .001 * maximum_rate);
using times = std::array<unsigned, stages>;

// Round cumulative positions so the last echo falls exactly on Length.
constexpr times delays(unsigned frames) noexcept {
  times result{};
  unsigned position = 0, last = 0;
  for (unsigned i = 0; i < stages; ++i) {
    position += weights[i];
    const unsigned next = ((frames - stages) * position + sum / 2) / sum;
    result[i] = 1 + next - last;
    last = next;
  }
  return result;
}

constexpr auto storage = [] {
  times ends = delays(maximum);
  unsigned total = 0;
  for (auto& end : ends) {
    total += std::bit_ceil(end + 1);
    end = total;
  }
  return ends;
}();

struct shape {
  double density{}, balance{};
  std::array<sample_pair, std::ranges::max(directions) + 1> axes{};

  void set(double spread, double bias) noexcept {
    density = spread;
    balance = bias;
    for (unsigned i = 0; i < axes.size(); ++i) {
      const double phase = .25 + ((double(i) - 2) * spread - bias) * .00125;
      const auto [s, c] = signal::sine.quadrature(signal::fraction(phase));
      // Correct the tiny length error of the interpolated unit vector.
      const double scale = 1.5 - .5 * (s * s + c * c);
      axes[i] = {scale * c, scale * s};
    }
  }
};

} // namespace

struct diffuser::network {
  std::array<float, storage.back()> history;

  struct {
    unsigned tick{}, filled{}, length{};
    times old{}, next{};
    double progress = stages;
    shape field;
    stereo_levels mix;
  } state{};

  sample_pair scatter(sample_pair x) noexcept {
    const auto& [tick, filled, length, old, next, progress, field, mix] = state;
    unsigned base = 0;
    for (unsigned i = 0; i < stages; ++i) {
      const auto [l, r] = field.axes[directions[i]];
      const unsigned mask = storage[i] - base - 1;
      const auto read = [&](unsigned delay) -> double {
        return delay <= filled ? history[base + ((tick - delay) & mask)] : 0;
      };
      double echo = read(next[i]);
      if (progress < i + 1 && old[i] != next[i]) {
        const double t = signal::smoothstep(std::max(0., progress - i));
        echo = std::lerp(read(old[i]), echo, t);
      }
      // Delay only the projection onto (l, r). What passes straight
      // through is perpendicular, so the two powers add exactly.
      const double send = x.left * l + x.right * r;
      history[base + (tick & mask)] = float(send);
      x.left += (echo - send) * l;
      x.right += (echo - send) * r;
      base = storage[i];
    }
    return x;
  }
};

diffuser::diffuser() : data(std::make_unique_for_overwrite<network>()) {}

diffuser::~diffuser() = default;
diffuser::diffuser(diffuser&&) noexcept = default;
diffuser& diffuser::operator=(diffuser&&) noexcept = default;

void diffuser::reset() noexcept {
  data->state = {};
}

unsigned diffuser::length(const control_values& m, double rate) noexcept {
  return std::clamp(unsigned(std::round(m.time() * rate * .001)), stages, maximum);
}

void diffuser::run(const control_values& m, double rate, stereo_block block) noexcept {
  auto& s = data->state;
  const unsigned frames = length(m, rate);
  const stereo_levels gain(m.mix());
  if (!s.filled) {
    s.length = frames;
    s.next = delays(frames);
    s.field.set(m.density(), m.balance());
    s.mix = gain;
  }
  const double speed = signal::response_step(rate, 4);
  for (unsigned i = 0; i < block.left.size(); ++i) {
    // Stagger the fades so a resize never fades all the paths at once.
    if (s.progress >= stages && s.length != frames) {
      s.old = s.next;
      s.next = delays(frames);
      s.length = frames;
      s.progress = 0;
    }
    if (s.progress < stages) {
      s.progress += 1000 / rate;
    }
    if (s.field.density != m.density() || s.field.balance != m.balance()) {
      auto spread = s.field.density, bias = s.field.balance;
      signal::smooth(spread, m.density(), speed);
      signal::smooth(bias, m.balance(), speed);
      s.field.set(spread, bias);
    }
    s.mix.approach(gain, speed);
    const auto wet = data->scatter({block.left[i], block.right[i]});
    block.mix(i, wet, s.mix);
    ++s.tick;
    s.filled = std::min(s.filled + 1, maximum);
  }
}

} // namespace knf::dsp
