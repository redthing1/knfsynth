#include "knf/dsp/sources/field_surface.hpp"
#include "knf/dsp/sources/source.hpp"

namespace knf::dsp {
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
  if (fresh) {
    position = signal::scan_position(m, play.position);
  }

  // spread coarse hand movements over several control intervals. a constant
  // lookahead in the denominator preserves the slope across host splits.
  double target = signal::scan_position(m, play.position + until * step);
  if (m.clock() == 3 && m.ridges()) {
    target = position + (target - position) * until / (until + .009 * slice.rate);
  }
  follow(field, target, until, fresh);

  // take the short way across a loop boundary.
  const bool loop = m.clock() == 1;
  const double end = loop ? target + std::round(position - target) : target;
  const auto path = slice.ramp_to(position, end);
  if (loop) {
    position = signal::fraction(position);
  }

  const double speed = std::abs(path.step);
  const double depth = field_surface::depth(m.ridges(), speed * slice.rate);
  if (fresh) {
    contact = depth;
  }
  const auto amount = slice.ramp_to(contact, depth);
  const bool moving = amount.start || amount.step;
  const field_surface surface(random.seed, speed);

  for (unsigned i = 0; i < slice.frames; ++i) {
    const double weight = moving ? surface.pressure(signal::fraction(path(i)), amount(i)) : 1;
    double sum = 0;
    for (auto& band : bands) {
      const double re = band.x;
      band.x = re * band.a - band.y * band.b + random.next() * weight;
      band.y = band.y * band.a + re * band.b;
      band.level += band.delta;
      sum += band.y * band.level * band.gain;
    }
    out[i] = float(sum);
  }
  play.advance(step * slice.frames);
  return position;
}
} // namespace knf::dsp
