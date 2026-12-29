#include "knf/dsp/effects/pitch_shift.hpp"

#include <bit>

namespace knf::dsp {
namespace {

constexpr double window = port(module_kind::transpose, "time")->maximum * .001;
constexpr double reach = .011;
constexpr unsigned lobes = 10, resolution = 1024;
// In reverse at +24 st the read position recedes by five samples per frame.
constexpr unsigned capacity =
    std::bit_ceil(unsigned((5 * window + 2 * reach) * maximum_rate) + 128);

const auto kernel = [] {
  std::array<double, lobes * resolution + 1> result{1};
  for (unsigned i = 1; i < result.size(); ++i) {
    const double x = signal::pi * i / resolution;
    const double w = .42 + .5 * std::cos(x / lobes) + .08 * std::cos(2 * x / lobes);
    result[i] = w * std::sin(x) / x;
  }
  return result;
}();

} // namespace

pitch_shift::pitch_shift() : history(std::make_unique_for_overwrite<frame[]>(capacity)) {}

pitch_shift::frame pitch_shift::past(unsigned age) const noexcept {
  return age < state.filled ? history[(state.tick - age) & (capacity - 1)] : frame{};
}

sample_pair pitch_shift::sample(head& read) const noexcept {
  // The resampling filter widens as the head speeds up. Filtering each
  // reader separately also keeps an interval change out of the old slice.
  const double extent = lobes / read.band;
  const unsigned first = unsigned(read.age - extent) + 1;
  const unsigned last = unsigned(read.age + extent);
  sample_pair result{};
  for (unsigned i = first; i <= last; ++i) {
    const double x = std::abs(i - read.age) * read.band * resolution;
    const auto j = std::min(unsigned(x), lobes * resolution - 1);
    const double weight = kernel[j] + (x - j) * (kernel[j + 1] - kernel[j]);
    const auto value = past(i);
    result.left += weight * value.left;
    result.right += weight * value.right;
  }
  read.age += read.step;
  return {result.left * read.band, result.right * read.band};
}

double pitch_shift::match(double age, unsigned radius, double rate) const noexcept {
  // Align both channels with the same offset. A coarse search for a
  // similar stretch of waveform is followed by a sample-accurate pass.
  const unsigned stride = std::max(1u, unsigned(std::round(rate / 6000)));
  constexpr unsigned points = 48;
  const unsigned near = unsigned(std::round(state.fading.age));
  const unsigned centre = unsigned(std::round(age));
  if (state.filled <= std::max(centre + radius, near) + stride * points) {
    return age;
  }
  double best = 0;
  unsigned found = centre;
  const auto score = [&](unsigned candidate) {
    double cross = 0, energy = 1e-14;
    for (unsigned i = 0; i < points * stride; i += stride) {
      const auto a = past(near + i), b = past(candidate + i);
      cross += a.left * b.left + a.right * b.right;
      energy += a.left * a.left + a.right * a.right + b.left * b.left + b.right * b.right;
    }
    return 2 * cross / energy;
  };
  for (unsigned at = centre - radius; at <= centre + radius; at += stride) {
    const double shift = (double(at) - centre) / radius;
    const double value = score(at) - .025 * shift * shift;
    if (value > best) {
      found = at;
      best = value;
    }
  }
  const auto peak = found;
  best = score(found);
  for (unsigned i = std::max(centre - radius, peak - stride);
       i <= std::min(centre + radius, peak + stride);
       ++i) {
    const double value = score(i);
    if (value > best) {
      found = i;
      best = value;
    }
  }
  if (best < .15) {
    return age;
  }
  const double a = score(found - 1), b = score(found + 1);
  const double curve = 2 * best - a - b;
  const double fine = curve > 0 ? std::clamp(.5 * (b - a) / curve, -.5, .5) : 0;
  return found + fine + state.fading.age - near;
}

void pitch_shift::launch(const control_values& m, double rate) noexcept {
  const unsigned radius = unsigned(std::round(reach * rate));
  const unsigned hop = unsigned(std::round(m.time() * .0005 * rate));
  const double ratio = std::exp2(m.tune() / 12);
  const double step = 1 - (m.type() ? -ratio : ratio);
  const double band = ratio <= 1 ? 1 : .8 / ratio;
  // Each reader lives through its own fade-in and the next fade-out.
  // Reserve both now so resizing can never run it past the writer.
  const bool first = !state.next;
  state.elapsed = 0;
  state.overlap = first ? hop : state.next;
  state.next = hop;
  const double age =
      std::ceil(lobes / band) + 2 + radius + std::max(0., -step) * (state.overlap + hop);
  state.fading = first ? head{age + step * hop, step, band} : state.rising;
  const double tight = first || m.blur() == 100 ? age : match(age, radius, rate);
  const double loose = age + state.random.next() * radius;
  state.rising = {std::lerp(tight, loose, m.blur() * .01), step, band};
}

void pitch_shift::run(const control_values& m, double rate, stereo_block audio) noexcept {
  const bool unity = !m.type() && !m.tune() && !m.blur();
  const stereo_levels target(unity ? 0 : m.mix());
  const double slew = signal::response_step(rate, 5);
  if (!state.filled) {
    state.mix = target;
  }
  for (unsigned i = 0; i < audio.left.size(); ++i) {
    history[state.tick & (capacity - 1)] = {audio.left[i], audio.right[i]};
    state.filled = std::min(capacity, state.filled + 1);
    if (state.elapsed == state.overlap) {
      launch(m, rate);
    }
    const auto a = sample(state.fading), b = sample(state.rising);
    const double t = signal::smoothstep(double(state.elapsed) / state.overlap);
    const sample_pair y{std::lerp(a.left, b.left, t), std::lerp(a.right, b.right, t)};
    state.mix.approach(target, slew);
    audio.mix(i, y, state.mix);
    if (unity && !audio.tap[0].empty()) {
      const auto input = past(0);
      audio.tap[0][i] = input.left;
      audio.tap[1][i] = input.right;
    }
    ++state.tick;
    ++state.elapsed;
  }
}
} // namespace knf::dsp
