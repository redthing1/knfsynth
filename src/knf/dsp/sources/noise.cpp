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

void field_source::retune(const control_values& m, double frequency, double rate) noexcept {
  using namespace signal;
  if (shift == frequency && focus == m.focus() && tilt == m.tilt()) {
    return;
  }

  shift = frequency;
  focus = m.focus();
  tilt = m.tilt();

  const auto& edges = noise_field::edges;
  const double width = std::exp2((50 - focus) * .038);
  for (unsigned i = 0; i < bands.size(); ++i) {
    auto& band = bands[i];
    const double f = shift * .5 * (edges[i] + edges[i + 1]);
    const double r = std::exp(-pi * shift * (edges[i + 1] - edges[i]) * width / rate);
    const double weight = std::exp2(tilt * .01 * (i / 5. - 1.5));
    band.a = r * sine(f / rate + .25);
    band.b = r * sine(f / rate);
    band.gain = .17 * weight * unit((.48 - f / rate) * 18) * std::sqrt(6 * (1 - r * r));
  }
}

void field_source::follow(
    const noise_field& field, double time, unsigned count, bool fresh
) noexcept {
  const auto& frames = field.frames;
  unsigned right = 1;
  while (right + 1 < frames.size() && time > frames[right].at) {
    ++right;
  }
  const auto& a = frames[right - 1];
  const auto& b = frames[right];
  const double u = signal::unit((time - a.at) / (b.at - a.at));

  for (unsigned j = 0; j < bands.size(); ++j) {
    auto& band = bands[j];
    const double target = float(a.bands[j] + u * (b.bands[j] - a.bands[j]));
    if (fresh) {
      band.level = target;
    }
    band.delta = (target - band.level) / count;
  }
}

double field_source::render(
    const control_values& m,
    const noise_field& field,
    const render_slice& slice,
    sample_block& out
) noexcept {
  if (random.seed != m.seed()) {
    random.seed = unsigned(m.seed());
    random.bits = random.seed * 92657 + 53;
  }

  const bool fresh = shift == 0;
  const double frequency = std::exp2(m.shift() / 12) * std::pow(slice.hz / 220, m.key() * .01);
  retune(m, frequency, slice.rate);

  const unsigned until = slice.frames + slice.remaining;
  const double step = play.begin_scan(slice, m);
  // aim for the same control boundary even when the host splits this interval.
  follow(field, signal::scan_position(m, play.position + until * step), until, fresh);

  for (unsigned i = 0; i < slice.frames; ++i) {
    double sum = 0;
    for (auto& band : bands) {
      const double re = band.x;
      band.x = re * band.a - band.y * band.b + random.next();
      band.y = band.y * band.a + re * band.b;
      band.level += band.delta;
      sum += band.y * band.level * band.gain;
    }
    out[i] = float(sum);
  }
  play.advance(step * slice.frames);
  return signal::scan_position(m, play.position);
}
} // namespace knf::dsp
