#include "knf/dsp/effects/harmonic_split.hpp"
#include "knf/dsp/signal.hpp"

#include <algorithm>
#include <cmath>

namespace knf::dsp {
namespace {

// narrow the last bands before they meet their own images.
double taper(double frequency) noexcept {
  const double edge = signal::unit((.5 - frequency) / .04);
  return edge * (2 - edge);
}

double bandwidth(double pitch, double focus) noexcept {
  // the six-hertz minimum stops where it would swamp subsonic spacing.
  const double wide = .7 * pitch;
  return std::min(wide, std::max(6., wide * std::pow(.04, .01 * focus)));
}

struct bank {
  using row = std::array<double, harmonic_grid::count>;
  row cosine, sine, link, drive;
  double gain;
  unsigned active{}, size{};

  bank(double spacing, double coupling, const row& levels) noexcept {
    const double x = std::cos(signal::tau * spacing);
    const double y = std::sin(signal::tau * spacing);
    double c = 1, s = 0, load = 1;

    for (unsigned i = 0; i < levels.size(); ++i) {
      const double frequency = spacing * (i + 1);
      if (frequency >= .5) {
        break;
      }
      const double next = c * x - s * y;
      s = s * x + c * y;
      c = next;
      if (levels[i]) {
        const double h = coupling * levels[i] * taper(frequency);
        link[size] = h;
        cosine[size] = c;
        sine[size] = s;
        load += h * h;
        active |= 1u << i;
        ++size;
      }
    }

    gain = 1 / load;
    for (unsigned i = 0; i < size; ++i) {
      drive[i] = 2 * gain * link[i];
    }
  }

  // one shared residual drives every rotation. for any set of links the
  // increase in stored energy is 4 * residual * (input - residual).
  double step(auto& side, double input) const noexcept {
    double even = 0, odd = 0;
    unsigned i = 0;
    for (; i + 1 < size; i += 2) {
      even += link[i] * side.v[i];
      odd += link[i + 1] * side.v[i + 1];
    }
    if (i < size) {
      even += link[i] * side.v[i];
    }

    const double delta = input - (even + odd);
    for (i = 0; i < size; ++i) {
      const double v = side.v[i] + delta * drive[i];
      const double w = side.w[i];
      side.v[i] = cosine[i] * v - sine[i] * w;
      side.w[i] = sine[i] * v + cosine[i] * w;
    }
    return input - gain * delta;
  }
};

} // namespace

harmonic_grid::harmonic_grid(const control_values& m, double key, double sample_rate) noexcept
    : pitch(m.tune() * signal::key_ratio(key, m.key())), width(bandwidth(pitch, m.q())),
      rate(sample_rate), teeth(unsigned(m.teeth() + .5)) {}

std::complex<double> harmonic_grid::response(double hz) const noexcept {
  if (hz <= 0 || hz >= rate * .5) {
    return {};
  }
  const double radians = signal::pi / rate;
  double sum = 0;
  for (unsigned bits = teeth; bits; bits &= bits - 1) {
    const double centre = pitch * (1 + std::countr_zero(bits));
    if (centre >= .5 * rate) {
      break;
    }
    // factor the cosine difference to retain precision at low pitches.
    const double gap =
        2 * std::sin(radians * (centre - hz)) * std::sin(radians * (centre + hz));
    if (gap == 0) {
      return 1.;
    }
    const double scale = taper(centre / rate);
    sum += scale * scale / gap;
  }
  const std::complex<double> load{0, radians * width * std::sin(2 * radians * hz) * sum};
  return load / (1. + load);
}

// keep adjacent storage for the active harmonics. a returning tooth
// starts empty, and its neighbours keep their own phase.
void harmonic_split::channel::retain(unsigned before, unsigned after) noexcept {
  channel kept;
  unsigned from = 0, to = 0;
  while (before && after) {
    if (before & after & 1) {
      kept.v[to] = v[from];
      kept.w[to] = w[from];
    }
    from += before & 1;
    to += after & 1;
    before >>= 1;
    after >>= 1;
  }
  *this = kept;
}

void harmonic_split::advance(double pitch, double h, double step) noexcept {
  // glide the fundamental before taking its multiples. this keeps
  // every rotation at unit magnitude through a pitch bend.
  const double move = 1. / remaining;
  const double next_spacing = remaining == 1 ? pitch : spacing + move * (pitch - spacing);
  const double next_coupling = remaining == 1 ? h : coupling + move * (h - coupling);

  unsigned slot = 0;
  for (unsigned i = 0; i < levels.size(); ++i) {
    const double value = (target.teeth >> i) & 1;
    const double level =
        remaining == 1 ? value : std::clamp(value, levels[i] - step, levels[i] + step);

    if (active & (1u << i)) {
      // narrow bands can hold a large charge. opening a link must not
      // multiply the voltage already audible at the summing node.
      const double before = coupling * levels[i] * taper(spacing * (i + 1));
      const double after = next_coupling * level * taper(next_spacing * (i + 1));
      if (after > before) {
        const double scale = before / after;
        for (auto& side : sides) {
          side.v[slot] *= scale;
          side.w[slot] *= scale;
        }
      }
      ++slot;
    }
    levels[i] = level;
  }

  spacing = next_spacing;
  coupling = next_coupling;
  --remaining;
}

void harmonic_split::run(
    const harmonic_grid& grid, buffers input, buffers output, unsigned frames
) noexcept {
  if (!frames) {
    return;
  }

  const unsigned glide = std::max(1u, unsigned(1 / signal::switch_step(grid.rate)));
  const double step = 1. / glide;
  const double pitch = std::min(grid.pitch / grid.rate, .5);
  const double h = pitch < .5 ? std::sqrt(signal::pi * grid.width / grid.rate) : 0;
  if (target != grid) {
    remaining = target.rate && (active || grid.teeth) ? glide : 1;
    target = grid;
  }

  unsigned start = 0;
  while (start < frames) {
    if (remaining) {
      advance(pitch, h, step);
    }

    const bank split(spacing, coupling, levels);
    if (active != split.active) {
      for (auto& side : sides) {
        side.retain(active, split.active);
      }
      active = split.active;
    }

    const unsigned end = remaining ? start + 1 : frames;
    for (unsigned ch = 0; ch < input.size(); ++ch) {
      auto& side = sides[ch];
      for (unsigned j = start; j < end; ++j) {
        (*output[ch])[j] = float(split.step(side, (*input[ch])[j]));
      }
    }
    start = end;
  }

  for (auto& side : std::span(sides).first(input.size())) {
    for (unsigned i = 0; i < levels.size(); ++i) {
      if (std::abs(side.v[i]) + std::abs(side.w[i]) < 1.e-30) {
        side.v[i] = side.w[i] = 0;
      }
    }
  }
}

} // namespace knf::dsp
