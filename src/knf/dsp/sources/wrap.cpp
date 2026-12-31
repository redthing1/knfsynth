#include "knf/dsp/sources/wrap.hpp"

#include "knf/dsp/sources/edges.hpp"

#include <cmath>

namespace knf::dsp {

void wrap_cycle::set(wrap_state shape, double drive_speed, double peak_speed) noexcept {
  const auto [drive, peak, fold, core] = shape;
  const double wet = 1 - core;
  const double fall = 1 - peak;

  // a wrap is a step of two. a reflection reverses the slope instead.
  // both happen at the same odd multiples, once on each side of the peak.
  int pairs = 0;
  while (wet && pairs < max_pairs && drive > 2 * pairs + 1) {
    ++pairs;
  }
  const double outer = (pairs & 1) ? 1 - 2 * fold : 1.;
  const double span = 2 * (wet * outer * drive + core);
  start = wet * outer * (2 * pairs - drive) - core;
  rise = span / peak;
  reset = rise / fall;

  count = 0;
  corners[count++] = {peak, peak_speed, 0, -reset};
  const double jump = 2 * wet * (1 - fold);
  const double bend = 4 * wet * fold * drive;
  const double travel = std::abs(drive_speed) * edges.radius;
  for (int k = -pairs; k < pairs; ++k) {
    const double level = 2 * k + 1;
    const double ratio = level / drive;
    const double t = .5 * (1 + ratio);

    // edges start together at the peak or reset. match their speeds
    // there so a vanishingly short pulse leaves no residual click.
    const double gap = drive - std::abs(level);
    const double apart = gap < travel ? signal::smoothstep(gap / travel) : 1;
    const double motion = -.5 * ratio * drive_speed * apart / drive;
    const double change = (k & 1) ? bend : -bend;

    corners[count++] = {t * peak, t * peak_speed + motion * peak, -jump, change / peak};
    corners[count++] = {1 - t * fall, t * peak_speed - motion * fall, jump, change / fall};
  }
}

double wrap_cycle::read(double phase, double rate, phase_motion::sweep sweep) const noexcept {
  // the ramp starts just after reset. sampling exactly on a crossing
  // must pick the same side as the step correction.
  rate += sweep.shift;
  const auto correct = [&](double p, double speed, double jump, double slope) {
    if (!sweep.amount && edges.local(std::abs(speed))) {
      return edges.periodic<true>(p, std::abs(speed), jump, slope);
    }
    return swept_edge(p, speed, sweep.amount, jump, slope);
  };
  double value = start + rise * phase + correct(phase, rate, 0, reset);
  for (const auto& [at, velocity, jump, slope] : breaks()) {
    const double distance = phase - at;
    if (distance >= 0) {
      value += jump + slope * distance;
    }
    const double p = distance < 0 ? distance + 1 : distance;
    value += correct(p, rate - velocity, jump, slope);
  }
  return value;
}

wrap_wave::wrap_wave(
    wrap_state& from,
    const control_values& m,
    const render_slice& slice,
    bool fresh,
    std::span<const phase_motion> motion,
    const projected_cycle* projection
) noexcept
    : modulation(motion) {
  const wrap_state to{m.turns(), m.symmetry() * .01, m.fold() * .5, m.core() * .01};
  if (fresh) {
    from = to;
  }
  const auto drive = slice.ramp_to(from.turns, to.turns);
  const auto peak = slice.ramp_to(from.peak, to.peak);
  const auto fold = slice.ramp_to(from.fold, to.fold);
  const auto core = slice.ramp_to(from.core, to.core);
  stride = drive.step || peak.step || fold.step || core.step;
  const auto n = stride ? slice.frames : 1;
  for (unsigned i = 0; i < n; ++i) {
    const auto read = [&](ramp r) { return projection ? projection->control(r, i) : r(i); };
    const wrap_state shape{read(drive), read(peak), read(fold), read(core)};
    shapes[i].set(shape, drive.step, peak.step);
  }
}

double wrap_wave::sample(
    double phase, double step, unsigned i, const projected_cycle::voice& send, double weight
) const noexcept {
  const auto& shape = shapes[i * stride];
  double direct = 1;
  if (send.cycle) {
    direct = send.piecewise(i, phase, step, weight, shape.breaks());
    if (!direct) {
      return 0;
    }
  }
  const auto sweep = modulation.empty() ? phase_motion::sweep{} : modulation[i].movement(step);
  return direct * shape.read(phase, step, sweep);
}

} // namespace knf::dsp
