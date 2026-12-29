#include "knf/dsp/effects/pitch_shift.hpp"
#include "knf/dsp/sinc.hpp"

#include <bit>

namespace knf::dsp {
namespace {

constexpr double window = port(module_kind::transpose, "time")->maximum * .001;
constexpr double reach = .011;

} // namespace

pitch_slices::pitch_slices(double seconds)
    : capacity(std::bit_ceil(unsigned(seconds * maximum_rate) + 128)),
      history(std::make_unique_for_overwrite<frame[]>(capacity)) {}

void pitch_slices::push(sample_pair x) noexcept {
  history[state.tick & (capacity - 1)] = {float(x.left), float(x.right)};
  state.filled = std::min(capacity, state.filled + 1);
}

pitch_slices::frame pitch_slices::past(unsigned age) const noexcept {
  return age < state.filled ? history[(state.tick - age) & (capacity - 1)] : frame{};
}

sample_pair pitch_slices::sample(head& read) const noexcept {
  // The resampling filter widens as the head speeds up. Filtering each
  // reader separately also keeps an interval change out of the old slice.
  const double extent = sinc::lobes / read.band;
  const unsigned first = unsigned(read.age - extent) + 1;
  const unsigned last = unsigned(read.age + extent);
  sample_pair result{};
  for (unsigned i = first; i <= last; ++i) {
    const double weight = sinc::weight(i - read.age, read.band);
    const auto value = past(i);
    result.left += weight * value.left;
    result.right += weight * value.right;
  }
  read.age += read.step;
  return {result.left * read.band, result.right * read.band};
}

double pitch_slices::match(double age, unsigned radius, double rate) const noexcept {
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

void pitch_slices::launch(
    double rate, unsigned hop, double ratio, double lead, double blur, double scatter
) noexcept {
  const unsigned radius = unsigned(std::round(reach * rate));
  const double step = 1 - ratio;
  const double band = std::abs(ratio) <= 1 ? 1 : .8 / std::abs(ratio);
  // Each reader lives through its own fade-in and the next fade-out.
  // Reserve both now so resizing can never run it past the writer.
  const bool first = !state.next;
  state.elapsed = 0;
  state.overlap = first ? hop : state.next;
  state.next = hop;
  const double safe =
      std::ceil(sinc::lobes / band) + 2 + radius + std::max(0., -step) * (state.overlap + hop);
  const double age = std::max(safe, lead - step * state.overlap);
  state.fading = first ? head{age + step * hop, step, band} : state.rising;
  const double tight = first || blur == 1 ? age : match(age, radius, rate);
  state.rising = {std::lerp(tight, age + scatter * radius, blur), step, band};
}

sample_pair pitch_slices::next() noexcept {
  const auto a = sample(state.fading), b = sample(state.rising);
  const double t = signal::smoothstep(double(state.elapsed) / state.overlap);
  ++state.tick;
  ++state.elapsed;
  return {std::lerp(a.left, b.left, t), std::lerp(a.right, b.right, t)};
}

void tap_pitch::reset() noexcept {
  slices.reset();
  direct = ahead = {};
  low = {};
  mix = interval = 0;
}

void tap_pitch::set(double semitones, double rate) noexcept {
  interval = semitones;
  if (active()) {
    direct.transient(4, 42, rate);
    ahead.transient(4, 42, rate);
  }
}

sample_pair tap_pitch::process(
    sample_pair plain, sample_pair early, double advance, double rate, double tone, double fade
) noexcept {
  low.left += tone * (early.left - low.left);
  low.right += tone * (early.right - low.right);
  // Keep the leading edge on the clock. A click can otherwise fall
  // between windows when shifting down, or play twice when shifting up.
  const auto attack = [](follower& f, sample_pair x) {
    const double rise = f.fraction(std::max(std::abs(x.left), std::abs(x.right)));
    return signal::smoothstep(signal::unit(1.25 * (rise - .15)));
  };
  const double body = 1 - attack(ahead, low);
  slices.push({body * low.left, body * low.right});
  if (slices.ready()) {
    slices.launch(rate, unsigned(std::round(hop * rate)), std::exp2(interval / 12), advance);
  }
  auto y = slices.next();
  const double hit = attack(direct, plain);
  y.left += hit * plain.left;
  y.right += hit * plain.right;
  if (slices.filled() > advance) {
    signal::smooth(mix, interval != 0, fade);
  }
  if (!interval && !mix) {
    reset();
  }
  return {std::lerp(plain.left, y.left, mix), std::lerp(plain.right, y.right, mix)};
}

// In reverse at +24 st the read position recedes by five samples per frame.
pitch_shift::pitch_shift() : slices(5 * window + 2 * reach) {}

void pitch_shift::run(const control_values& m, double rate, stereo_block audio) noexcept {
  const bool unity = !m.type() && !m.tune() && !m.blur();
  const stereo_levels target(unity ? 0 : m.mix());
  const double slew = signal::response_step(rate, 5);
  if (!slices.filled()) {
    mix = target;
  }
  for (unsigned i = 0; i < audio.left.size(); ++i) {
    const sample_pair input{audio.left[i], audio.right[i]};
    slices.push(input);
    if (slices.ready()) {
      const unsigned hop = unsigned(std::round(m.time() * .0005 * rate));
      const double ratio = std::exp2(m.tune() / 12);
      slices.launch(rate, hop, m.type() ? -ratio : ratio, 0, .01 * m.blur(), random.next());
    }
    mix.approach(target, slew);
    audio.mix(i, slices.next(), mix);
    if (unity && !audio.tap[0].empty()) {
      audio.tap[0][i] = float(input.left);
      audio.tap[1][i] = float(input.right);
    }
  }
}
} // namespace knf::dsp
