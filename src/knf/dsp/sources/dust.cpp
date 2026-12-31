#include "knf/dsp/sources/dust.hpp"
#include "knf/dsp/signal.hpp"

namespace knf::dsp {
namespace {

// Leave room between impacts even at the lowest device rate. One sample
// can contain at most one new hit.
constexpr double shortest = .16;
static_assert(port(module_kind::dust, "rate")->maximum < shortest * minimum_rate);

} // namespace

dust_impact dust_impact::at(const control_values& m, unsigned index) noexcept {
  const auto seed = unsigned(m.seed()) * 0x9e3779b1u + index * 2;
  const double scatter = m.scatter() * .01;
  const double strength = index ? 1 - .74 * scatter * signal::dice(seed) : 1;

  // Cap long silences and keep the mean period unchanged as scatter rises.
  const double wait = std::min(4., -std::log1p(-signal::dice(seed + 1)));
  const double mean = 1 - std::exp(-4.);
  return {strength, 1 + scatter * (1 - shortest) * (wait / mean - 1)};
}

double dust_source::render(
    const control_values& m,
    const render_slice& slice,
    sample_block& out,
    trigger_events* events
) noexcept {
  const double step = m.rate() / slice.rate;
  const double width = std::max(3., m.size() * .001 * slice.rate);
  const double dx = 3 / width;
  const double decay = std::exp(-dx);

  for (unsigned i = 0; i < slice.frames; ++i) {
    // The pulse is the derivative of x^3 exp(-x). It changes sign at
    // Size and has zero net area. Evolve the four moments of all ringing
    // impacts together, then integrate over the sample interval.
    const double before = d;
    d = decay * (d + dx * (3 * c + dx * (3 * b + dx * a)));
    c = decay * (c + dx * (2 * b + dx * a));
    b = decay * (b + dx * a);
    a *= decay;

    // A hit on a sample boundary belongs to the next frame, including
    // when repeated subtraction leaves it a fraction of an ulp early.
    if (remaining < step * (1 - 1.e-8)) {
      const auto hit = dust_impact::at(m, next++);
      if (events) {
        events->add(i, 0, hit.strength);
      }
      const double x = dx * (1 - std::max(0., remaining) / step);
      const double add = hit.strength * std::exp(-x);
      a += add;
      b += add * x;
      c += add * x * x;
      d += add * x * x * x;
      gap = hit.gap;
      remaining += gap;
    }
    remaining -= step;
    out[i] = float((d - before) / dx);
    if (a + d < 1.e-20) {
      a = b = c = d = 0;
    }
  }
  return next - remaining / gap;
}

} // namespace knf::dsp
