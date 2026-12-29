#include "knf/dsp/effects/shifter.hpp"

namespace knf::dsp {
namespace {

// Keep the entire upward excursion below Nyquist even at low device rates.
// Move the existing guard's stop band by substituting (z^-1 - a)/(1 - a z^-1).
nyquist_guard::coefficients bandwidth(double rate) noexcept {
  constexpr auto kind = module_kind::shifter;
  constexpr double reach = port(kind, "shift")->maximum + port(kind, "spread")->maximum;
  constexpr double margin = .022;
  auto filter = nyquist_guard::full;
  if (reach <= margin * rate) {
    return filter;
  }
  const double k = std::tan(signal::pi * reach / rate) / std::tan(signal::pi * margin);
  const double a = (k - 1) / (k + 1);
  const auto warp = [a](auto taps) {
    decltype(taps) output{};
    for (unsigned i = 0; i < taps.size(); ++i) {
      decltype(taps) term{taps[i]};
      for (unsigned j = 0; j < taps.size() - 1; ++j) {
        const double b = j < i ? -a : 1;
        const double c = j < i ? 1 : -a;
        for (unsigned n = j + 1; n > 0; --n) {
          term[n] = b * term[n] + c * term[n - 1];
        }
        term[0] *= b;
      }
      for (unsigned j = 0; j < taps.size(); ++j) {
        output[j] += term[j];
      }
    }
    return output;
  };
  filter.b = warp(filter.b);
  filter.a = warp(filter.a);
  const double scale = 1 / filter.a.front();
  for (unsigned i = 0; i < filter.a.size(); ++i) {
    filter.a[i] *= scale;
    filter.b[i] *= scale;
  }
  return filter;
}

} // namespace

double shifter::channel::step(
    double input,
    double target,
    double loop,
    double speed,
    double period,
    const nyquist_guard::coefficients& band
) noexcept {
  // Split into a pair in quadrature. Each stage is (z^-2 - a) / (1 - a z^-2).
  // The imaginary path has an extra sample of delay. Fit the relative phase to
  // pi/2 from 0.00028 radians/sample to its mirror about Nyquist.
  static constexpr std::array poles{
      .999852394215131,
      .999516752674480,
      .999048842708238,
      .998321059320683,
      .997135426542988,
      .995170387705916,
      .991895679956245,
      .986435217397273,
      .977349392744122,
      .962301656381182,
      .937583594539570,
      .897538171427780,
      .834137696432222,
      .737509301468833,
      .599147245757823,
      .420159453679291,
      .224043897992675,
      .063241253812336
  };
  const double sample = guard.process(input + last * loop, band);
  double real = sample, imag = lag;
  lag = sample;
  auto& memory = bank[parity];
  parity ^= 1;
  const auto section = [&](unsigned j, double x) {
    const double y = memory[j] - poles[j] * x;
    memory[j] = x + poles[j] * y;
    return y;
  };
  for (unsigned j = 0; j < poles.size(); j += 2) {
    imag = section(j, imag);
    real = section(j + 1, real);
  }
  const auto [s, c] = signal::sine.quadrature(phase);
  last = real * c - imag * s;
  signal::smooth(hz, target, speed);
  phase = signal::fraction(phase + hz * period);
  // At rest remove the allpass phase as well as the frequency offset.
  signal::smooth(active, target != 0 || loop != 0, speed);
  return last;
}

void shifter::channel::clear_tiny_values() noexcept {
  guard.clear_tiny_values();
  clear_tiny(lag);
  clear_tiny(last);
  for (auto& row : bank) {
    for (auto& x : row) {
      clear_tiny(x);
    }
  }
}

void shifter::run(const control_values& m, double sample_rate, stereo_block audio) noexcept {
  const auto [l, r] = frequency_offsets(m);
  const double loop = m.feedback() * .01;
  const stereo_levels gain(m.mix());
  if (rate != sample_rate) {
    *this = {};
    rate = sample_rate;
    band = bandwidth(rate);
    left.hz = l;
    right.hz = r;
    left.active = l != 0 || loop != 0;
    right.active = r != 0 || loop != 0;
    mix = gain;
    feedback = loop;
  }
  const double speed = signal::response_step(rate, 5);
  for (unsigned i = 0; i < audio.left.size(); ++i) {
    signal::smooth(feedback, loop, speed);
    mix.approach(gain, speed);
    const auto process =
        [&](channel& side, double offset, float& sample, std::span<float> tap) {
          const double x = sample;
          const double y = side.step(x, offset, feedback, speed, 1 / rate, band);
          // An unshifted side stays at unity even with a partial wet mix.
          sample = float(x + side.active * (x * (mix.dry - 1) + y * mix.wet));
          if (!tap.empty()) {
            tap[i] = float(x + side.active * (y - x));
          }
        };
    process(left, l, audio.left[i], audio.tap[0]);
    process(right, r, audio.right[i], audio.tap[1]);
  }
  left.clear_tiny_values();
  right.clear_tiny_values();
}

} // namespace knf::dsp
