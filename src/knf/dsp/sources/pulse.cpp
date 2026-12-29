#include "knf/dsp/sources/pulse.hpp"
#include "knf/math/fft.hpp"

#include <algorithm>
#include <bit>
#include <numbers>

namespace knf::dsp {

// hold the natural spectrum while the clock bends. the projection filter
// removes the resulting sidebands above nyquist after the phase change.
void pulse_spectrum::reconstruct(band pitch) noexcept {
  if (active.count == pitch.count &&
      (active.rate == pitch.rate ||
       (active.full == active.count && pitch.full == pitch.count))) {
    return;
  }
  active = pitch;

  // reconstruct the base and its change in one inverse transform.
  static constexpr unsigned limit = capacity * 4;
  static_assert(limit <= fft::max_size);
  std::array<fft::bin, limit> work;
  const unsigned size = std::max(16u, std::bit_ceil(6 * pitch.count));
  std::fill_n(work.begin(), size, fft::bin{});
  work[0] = {harmonics[0].cosine, harmonics[0].delta_cosine};
  for (unsigned k = 1; k <= pitch.count; ++k) {
    const auto [x, y, dx, dy] = harmonics[k];
    const float gain = k <= pitch.full ? .5f : float(.5 * pitch.taper(k));
    work[k] = {gain * (x + dy), gain * (dx - y)};
    work[size - k] = {gain * (x - dy), gain * (dx + y)};
  }
  fft::inverse({work.data(), size});

  const auto fill = [&](auto& table, float fft::bin::* field) {
    table.prepare(size, [&](auto samples) {
      for (unsigned i = 0; i < size; ++i) {
        samples[i] = work[i].*field;
      }
    });
  };
  fill(base, &fft::bin::real);
  if (last.start != last.end) {
    fill(delta, &fft::bin::imag);
  }
}

pulse_wave::pulse_wave(
    const control_values& m,
    const render_slice& slice,
    pulse_state& state,
    pulse_spectrum& memory,
    std::span<const phase_motion> shifts
) noexcept
    : spectrum(memory), motion{.55 + .043 * m.bend(), .01 * m.detail(), 0, 0},
      modulation(shifts), core(m.core() * .01), bite(m.bite() * .013) {
  const double age = std::max(0., slice.age_ms - slice.elapsed * 1000. / slice.rate);
  const double fall = m.drift() * .004 * std::max(0., 1 - age / (m.motion() * slice.duration));
  const double target = std::clamp(m.density() * (1 + fall), 1., 24.);

  // a host block may split one ramp. retain its original endpoints,
  // unless a live edit retargets the remaining samples.
  if (slice.elapsed <= state.first || !state.current || std::abs(state.to - target) > 1e-12) {
    state.from = state.current ? state.current : target;
    state.to = target;
    state.first = slice.elapsed;
  }
  motion.start = state.from;
  motion.end = state.to;
  const double elapsed = slice.elapsed - state.first;
  const double size = elapsed + slice.frames + slice.remaining;
  position = {elapsed / size, 1 / size};
  state.current = slice.remaining
                      ? motion.start + position(slice.frames) * (motion.end - motion.start)
                      : motion.end;

  scale = 1 / (1 - std::exp2(-motion.bend));
  slope = 2 * std::numbers::ln2 * motion.bend * scale;

  // reserve bandwidth for the leading edge even when detail is off.
  const double carrier = std::max(motion.start, motion.end) * slope;
  peak = std::max({52., carrier + 30, motion.detail ? 3 * carrier : 0.});
  correction =
      signal::smoothstep(signal::unit((std::abs(motion.end - motion.start) - .01) * 25));
}

// both endpoint signals are real. pack them as the real and imaginary
// parts of one cycle, then separate them using conjugate symmetry.
void pulse_wave::prepare() const noexcept {
  if (!spectrum.begin(motion)) {
    return;
  }
  const bool moving = motion.start != motion.end;

  // peak / onset bounds the period in samples once projection starts.
  // the upper fade-in limit below also keeps that period under capacity.
  static_assert(capacity <= fft::max_size);
  const unsigned size = std::min(capacity, std::bit_ceil(unsigned(peak / onset) + 1));
  const unsigned half = size / 2;
  const double ratio = std::exp2(-motion.bend / half);
  std::array<fft::bin, capacity> work;
  double decay = 1;
  for (unsigned i = 0; i < half; ++i) {
    const double u = double(i) / half;
    const double level = window(u) / size;
    const double travel = (1 - decay) * scale;
    const auto a = burst(motion.start * travel);
    const auto b = moving ? burst(motion.end * travel) : halves{};
    work[i] = {float(level * (a.same + a.opposite)), float(level * (b.same + b.opposite))};
    work[half + i] = {
        float(level * (a.same - a.opposite)), float(level * (b.same - b.opposite))
    };
    decay *= ratio;
  }

  fft::forward({work.data(), size});
  auto& parts = spectrum.harmonics;
  const auto [first, last] = work[0];
  parts[0] = {first, 0, moving ? last - first : 0, 0};
  for (unsigned i = 1; i < half; ++i) {
    const auto [a, b] = work[i];
    const auto [c, d] = work[size - i];
    const float x = a + c, y = d - b;
    parts[i] = {x, y, moving ? b + d - x : 0, moving ? a - c - y : 0};
  }
}

// the reset is linear. reuse each harmonic directly for the probes,
// including the separate sine clock at nonzero width.
sync_delta pulse_wave::difference(
    const sync_jump& jump, unsigned i, double step, double spread
) const noexcept {
  const auto& [main, side, bass, offset, rate, side_rate] = jump;
  const auto pitch = limit(bandwidth(step, i));
  const double t = position(i);
  const double pair = .5 * spread;
  const double level = bite * (1 - pair);
  sync_delta delta{};
  if (level && (pitch.mix < 1 || correction)) {
    delta = jump.difference([&](double phase, double) {
      return std::pair{level * direct(phase, t, pitch), 0.};
    });
  }

  const auto add = [&](unsigned k, double x, double y) {
    sync_filter::add_tone(
        delta.full, k * (main.before + offset), k * (main.after + offset), k * rate, x, y
    );
  };
  if (core) {
    add(1, 0, core * (1 - pair));
  }
  if (pair) {
    sync_filter::add_tone(
        delta.full, side.before + offset, side.after + offset, side_rate, 0, pair
    );
  }
  if (pitch.count) {
    prepare();
    for (unsigned k = 1; k <= pitch.count; ++k) {
      const auto& h = spectrum.harmonics[k];
      const double gain = level * pitch.mix * pitch.taper(k);
      add(k, gain * (h.cosine + t * h.delta_cosine), gain * (h.sine + t * h.delta_sine));
    }
  }
  return delta;
}

} // namespace knf::dsp
