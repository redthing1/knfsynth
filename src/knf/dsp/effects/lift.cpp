#include "knf/dsp/effects/lift.hpp"

namespace knf::dsp {
namespace {

constexpr double damping = std::numbers::sqrt2;

struct response {
  double centre, attack, release, balance;

  response(
      double target, double level, double rate, double attack_ms, double release_ms
  ) noexcept
      : centre(target), attack(signal::response_step(rate, attack_ms)),
        release(signal::response_step(rate, release_ms)), balance(level) {}

  double change(double power, double up, double down) const noexcept {
    if (power < 1e-8) {
      return 0;
    }
    const double db = 10 * std::log10(power);
    // Limit lift at both ends. A fading tail must still disappear into silence.
    const double floor = signal::smoothstep(signal::unit((db + 80) / 26));
    const double raise = std::min(18., soft_knee(centre - 3 - db) * up) * floor;
    const double cut = soft_knee(db - centre - 3) * down;
    return raise - cut;
  }
};

} // namespace

void lift::filter::step(double x, double g) noexcept {
  const double hp = (x - (damping + g) * band - low) / (1 + g * (damping + g));
  const double bp = band + g * hp;
  const double lp = low + g * bp;
  band = 2 * bp - band;
  low = 2 * lp - low;
}

void lift::filter::clear_tiny() noexcept {
  if (std::abs(low) < 1e-30) {
    low = 0;
  }
  if (std::abs(band) < 1e-30) {
    band = 0;
  }
}

std::array<double, 2> lift::crossover::split(double x, double g) noexcept {
  // Fourth-order Linkwitz-Riley for the meters and band headphones.
  // The two sides sum to the allpass of the first Butterworth section.
  const auto a = first, b = second;
  first.step(x, g);
  second.step(.5 * (first.low + a.low), g);
  const double lp = .5 * (second.low + b.low);
  const double all = x - damping * (first.band + a.band);
  return {lp, all - lp};
}

lift::bands lift::channel::detect(double x, double lo, double hi) noexcept {
  const auto [low, rest] = lower.split(x, lo);
  const auto [mid, high] = upper.split(rest, hi);
  return {low, mid, high};
}

void lift::channel::clear_tiny() noexcept {
  for (auto* f : {&lower.first, &lower.second, &upper.first, &upper.second, &bass, &treble}) {
    f->clear_tiny();
  }
}

// The audio stays in one path. Two moving shelves follow the gain ratios
// between neighbours. Equal gains leave the phase and waveform untouched.
lift::shelf::shelf(double edge, double ratio) noexcept {
  const double root = std::sqrt(ratio);
  g = edge / std::sqrt(root);
  band = .5 * damping * (root - 1);
  low = .5 * (ratio - 1);
}

double lift::shelf::apply(filter& memory, double x) const noexcept {
  const auto before = memory;
  memory.step(x, g);
  return x + band * (memory.band + before.band) + low * (memory.low + before.low);
}

void lift::run(
    const control_values& m, double rate, stereo_block audio, unsigned outlet
) noexcept {
  const auto edge = [rate](double hz) {
    return std::tan(signal::pi * std::min(.45, hz / rate));
  };
  const double lo = edge(m.bass()), hi = edge(m.treble());
  const double depth = m.mix() * .01;
  const double output = signal::gain(depth * m.trim());
  const double speed = signal::response_step(rate, 4);
  const double time = rate * m.speed();
  const double up = .0075 * m.up(), down = .0095 * m.down();
  const std::array curves{
      response(m.threshold() + 3, m.low(), time, 11, 185),
      response(m.threshold(), m.mid(), time, 4, 114),
      response(m.threshold() - 5, m.high(), time, 1.6, 76)
  };
  if (lower == 0) {
    lower = lo;
    upper = hi;
    trim = output;
    for (unsigned j = 0; j < section.size(); ++j) {
      section[j].gain = signal::gain(depth * curves[j].balance);
    }
  }

  for (unsigned i = 0; i < audio.left.size(); ++i) {
    signal::smooth(lower, lo, speed);
    signal::smooth(upper, hi, speed);
    signal::smooth(trim, output, speed);
    const double l = audio.left[i], r = audio.right[i];
    const auto a = left.detect(l, lower, upper), b = right.detect(r, lower, upper);
    for (unsigned j = 0; j < section.size(); ++j) {
      auto& state = section[j];
      const auto& curve = curves[j];
      state.left.update(a[j], curve.attack);
      state.right.update(b[j], curve.attack);
      if (!tick) {
        state.goal = curve.change(std::max(state.left.power, state.right.power), up, down);
      }
      signal::smooth(
          state.movement, state.goal, state.goal < state.movement ? curve.attack : curve.release
      );
      if (!tick) {
        state.target = signal::gain(depth * (state.movement + curve.balance));
      }
      signal::smooth(state.gain, state.target, speed);
    }
    tick = (tick + 1) % 8;
    const double high = section[2].gain;
    const shelf bass(lower, section[0].gain / section[1].gain);
    const shelf treble(upper, section[1].gain / high);
    const auto process = [&](channel& side, double x) {
      return high * treble.apply(side.treble, bass.apply(side.bass, x));
    };
    const double x = process(left, l), y = process(right, r);
    audio.left[i] = float(x * trim);
    audio.right[i] = float(y * trim);
    if (!audio.tap[0].empty()) {
      const unsigned band = outlet - 2;
      const bool solo = band < section.size();
      const double gain = solo ? section[band].gain : 1;
      audio.tap[0][i] = float((solo ? a[band] : x) * gain * trim);
      audio.tap[1][i] = float((solo ? b[band] : y) * gain * trim);
    }
    meter.dry_energy += l * l + r * r;
    meter.wet_energy += x * x + y * y;
  }
  left.clear_tiny();
  right.clear_tiny();
}

lift_meter lift::take_meter() noexcept {
  for (unsigned j = 0; j < section.size(); ++j) {
    meter.gain[j] = 20 * std::log10(section[j].gain);
  }
  const auto value = meter;
  meter.dry_energy = meter.wet_energy = 0;
  return value;
}

} // namespace knf::dsp
