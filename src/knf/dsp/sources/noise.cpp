#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/source.hpp"

namespace knf::dsp {

double noise_random::next() noexcept {
  bits = bits * 1664525u + 1013904223u;
  return std::int32_t(bits) / 2147483648.;
}

void noise_source::render(
    const control_values& m, const render_slice& slice, sample_block& out
) noexcept {
  if (random.seed != m.seed()) {
    random.seed = unsigned(m.seed());
    random.bits = random.seed * 196613 + 77;
  }

  const double step = 1 + std::round(m.grain() * m.grain() * .002);
  // count both periods in the same ticks. integral device rates meet at
  // exact boundaries, even when one sample straddles several grains.
  const double grain_ticks = step * slice.rate;
  constexpr double sample_ticks = signal::reference_rate;
  const double tone = 1 - std::exp(-signal::tau * m.tone() / slice.rate);

  auto play = [&](auto color) {
    auto next = [&] {
      held = color(random.next());
      ticks += grain_ticks;
    };
    for (unsigned i = 0; i < slice.frames; ++i) {
      if (ticks == 0) {
        next();
      }
      double sample = held;
      if (ticks < sample_ticks) {
        double area = held * ticks;
        do {
          const double overlap = std::min(sample_ticks - ticks, grain_ticks);
          next();
          area += held * overlap;
        } while (ticks < sample_ticks);
        sample = area / sample_ticks;
      }
      ticks -= sample_ticks;
      last += (sample - last) * tone;
      out[i] = float(last);
    }
  };

  switch (int(m.color())) {
  case 1:
    return play([&](double white) {
      pink1 = .997 * pink1 + .054 * white;
      pink2 = .928 * pink2 + .265 * white;
      pink3 = .661 * pink3 + .503 * white;
      return .95 * (pink1 + pink2 + pink3 + .285 * white);
    });
  case 2:
    return play([](double white) { return std::abs(white) > .82 ? white * 1.43 : 0; });
  case 3:
    return play([&](double white) {
      phase = signal::fraction(phase + step * 5147 / signal::reference_rate);
      side = signal::fraction(side + step * 7843 / signal::reference_rate);
      sub = signal::fraction(sub + step * 3163 / signal::reference_rate);
      return .67 * white + .25 * (phase > .5 ? 1 : -1) * (side > .5 ? 1 : -1) +
             .22 * (sub > .5 ? 1 : -1);
    });
  default:
    return play([](double white) { return white; });
  }
}

} // namespace knf::dsp
