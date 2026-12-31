#include "knf/dsp/sources/orbit.hpp"

#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/playback.hpp"
#include "knf/math/fft.hpp"

#include <algorithm>
#include <cmath>

namespace knf::dsp {
namespace {

// from one end of the cut to the other and back. the return is a reflection.
constexpr unsigned half = 512;
const auto position = [] {
  std::array<double, half + 1> path{};
  const double angle = signal::pi / (2 * half);
  const double gain = angle / std::sin(angle);
  for (unsigned i = 0; i <= half; ++i) {
    // correct the slight shrinkage from joining adjacent positions by straight lines.
    path[i] = std::clamp(-std::cos(i * signal::pi / half) * gain * gain, -1., 1.);
  }
  return path;
}();

struct point {
  unsigned index;
  double x, value, slope;
};

point read(std::span<const float> data, double x) noexcept {
  const unsigned i = std::min(unsigned(x), unsigned(data.size() - 2));
  const double start = data[i];
  const double slope = data[i + 1] - start;
  return {i, x, start + (x - i) * slope, slope};
}

using angular_grid = std::array<double, half + 3>;

// integrate the whole piecewise-linear segment against a cubic b-spline.
// the straight line through its right endpoint contributes in the ratio
// 4:33:22:1 from the left and 1:22:33:4 from the right, all divided by 120.
void deposit(std::span<const float> data, point from, point to, double* weights) noexcept {
  const double length = to.x - from.x;
  const double right = to.value, left = right - length * to.slope;
  weights[0] += 4 * left + right;
  weights[1] += 33 * left + 22 * right;
  weights[2] += 22 * left + 33 * right;
  weights[3] += left + 4 * right;
  if (from.index == to.index) {
    return;
  }

  // a slope change at u adds a triangle from 0 to u. its moments give
  // the exact correction even when many samples lie between two ticks.
  double a = 0, b = 0, c = 0, d = 0;
  double slope = from.slope;
  const double inverse = 1 / length;
  for (unsigned i = from.index + 1; i <= to.index; ++i) {
    const double next = double(data[i + 1]) - data[i];
    const double u = (i - from.x) * inverse;
    const double square = u * u;
    const double change = (next - slope) * square;
    a += change;
    b += change * u;
    c += change * square;
    d += change * square * u;
    slope = next;
  }
  weights[0] += length * (10 * a - 10 * b + 5 * c - d);
  weights[1] += length * (40 * a - 10 * c + 3 * d);
  weights[2] += length * (10 * a + 10 * b + 5 * c - 3 * d);
  weights[3] += length * d;
}

void traverse(std::span<const float> data, orbit_window cut, angular_grid& values) noexcept {
  const double last = double(data.size() - 1);
  const double centre = cut.centre * last;
  const double radius = std::abs(cut.radius) * last;
  const auto at = [&](unsigned i) {
    return read(data, std::clamp(centre + radius * position[i], 0., last));
  };
  auto left = at(0);
  for (unsigned i = 0; i < half; ++i) {
    const auto right = at(i + 1);
    deposit(data, left, right, values.data() + i);
    left = right;
  }
  values[1] *= 2;
  values[2] += values[0];
  values[half] += values[half + 2];
  values[half + 1] *= 2;
}

struct scale {
  double real, imag;
};

const auto scales = [] {
  // remove the spline's sinc^4 response, then soften the highest 32 harmonics.
  static_assert(sample_orbit::partials < half / 2);
  std::array<scale, sample_orbit::partials + 1> factors{};
  for (unsigned i = 1; i < factors.size(); ++i) {
    const double angle = signal::pi * i / half;
    const double correction = .5 * angle / std::sin(.5 * angle);
    const double taper = signal::smoothstep(signal::unit(double(factors.size() - i) / 32));
    const double level = taper * std::pow(correction, 4) / (120 * half);
    factors[i] = {level, level * (1 + std::sin(angle)) / std::cos(angle)};
  }
  return factors;
}();

void analyse(
    std::span<const float> data, orbit_window cut, sample_orbit::levels& levels
) noexcept {
  angular_grid values{};
  traverse(data, cut, values);

  // pair the even and odd phases in one transform. the mirrored cycle
  // has only cosine terms, and the zero bin is the unwanted dc.
  std::array<fft::bin, half> work;
  for (unsigned i = 0; i < half / 2; ++i) {
    const float odd = float(values[2 * i + 2]);
    work[i] = {float(values[2 * i + 1]), odd};
    work[half - 1 - i] = {float(values[2 * i + 3]), odd};
  }
  fft::forward(work);
  for (unsigned i = 1; i <= levels.size(); ++i) {
    const auto [real, imag] = work[i];
    const auto [a, b] = scales[i];
    const double coefficient = real * a + imag * b;
    levels[i - 1] = float(cut.radius < 0 && i % 2 ? -coefficient : coefficient);
  }
}

using spectrum = sample_orbit::spectrum;
using scan = sample_orbit::scan;

// cubic interpolation through the two measured positions between the
// endpoints. a jump to an unrelated region uses only its endpoints.
struct scan_weights {
  double first{}, second{}, end{};

  scan_weights() = default;

  scan_weights(double t, double curve) noexcept {
    if (curve) {
      const double w = 4.5 * t * (1 - t) * curve;
      first = w * (2 - 3 * t);
      second = w * (3 * t - 1);
    }
    end = t - (first + 2 * second) / 3;
  }

  double at(double base, const scan& path, unsigned i) const noexcept {
    return base + first * (path.first[i] - base) + second * (path.second[i] - base) +
           end * (path.end.amplitude[i] - base);
  }
};

struct segment {
  const spectrum& start;
  const scan* path{};
  ramp time{};
  double curve{};
};

void reconstruct(
    segment motion, double& phase, auto advance, std::span<float> out, double preview = 0
) noexcept {
  const auto& [start, path, time, curve] = motion;

  // a quarter turn starts at the centre of the cut. evaluate the cosine
  // series by clenshaw recurrence across eight independent frames.
  constexpr unsigned width = 8;
  constexpr double shoulder = .41, stop = .48;
  using row = std::array<double, width>;
  for (unsigned offset = 0; offset < out.size(); offset += width) {
    const unsigned n = std::min(width, unsigned(out.size()) - offset);
    row twice{}, older{}, prior{}, speed{};
    std::array<scan_weights, width> weights{};
    double low = 1, high = 0;
    for (unsigned j = 0; j < n; ++j) {
      const double step = advance(offset + j);
      speed[j] = preview ? preview : step;
      low = std::min(low, speed[j]);
      high = std::max(high, speed[j]);
      twice[j] = 2 * std::cos(signal::tau * (phase + .25));
      phase = signal::fraction(phase + step);
      if (path) {
        weights[j] = {time(offset + j), curve};
      }
    }

    const unsigned count = unsigned(std::min(double(start.amplitude.size()), stop / low));
    for (unsigned i = count; i > 0; --i) {
      const double base = start.amplitude[i - 1];
      const auto level = [&](unsigned j) {
        return path ? weights[j].at(base, *path, i - 1) : base;
      };
      const auto add = [&](auto amount) {
        for (unsigned j = 0; j < width; ++j) {
          const double current = amount(j) + twice[j] * prior[j] - older[j];
          older[j] = prior[j];
          prior[j] = current;
        }
      };
      if (i * high > shoulder) {
        add([&](unsigned j) {
          const double band = signal::unit((stop - i * speed[j]) / (stop - shoulder));
          return level(j) * signal::smoothstep(band);
        });
      } else if (path) {
        add(level);
      } else {
        // keep a held note independent of the scan interpolator on wasm.
        add([&](unsigned) { return base; });
      }
    }
    for (unsigned j = 0; j < n; ++j) {
      out[offset + j] = float(.5 * twice[j] * prior[j] - older[j]);
    }
  }
}

// adjacent windows follow the actual scan. as even the substeps stop
// overlapping, crossfade directly instead of visiting unrelated material.
double overlap(orbit_window a, orbit_window b) noexcept {
  const double span = 2 * std::min(std::abs(a.radius), std::abs(b.radius));
  if (span == 0 || a.direction() != b.direction()) {
    return 0;
  }
  const double distance =
      std::max(std::abs(b.start() - a.start()), std::abs(b.end() - a.end()));
  return signal::smoothstep(signal::unit(.5 * (3 - distance / span)));
}

} // namespace

orbit_window orbit_window::from(
    const control_values& m, std::size_t frames, double rate
) noexcept {
  const double start = m.start() * .01, end = m.end() * .01;
  const double direction = start < end ? 1. : -1.;
  const double length = std::abs(end - start);
  const double width = frames > 1 ? m.orbit_span() * .001 * rate / (frames - 1) : 0;
  const double radius = .5 * std::min(length, width);
  const double seek = std::clamp(m.seek() * .01 * length, radius, length - radius);
  return {start + direction * seek, direction * radius};
}

void orbit_cycle(
    std::span<const float> data, orbit_window cut, double hz, double rate, std::span<float> out
) noexcept {
  if (data.size() < 2 || out.empty() || !(hz > 0 && rate > 0)) {
    std::fill(out.begin(), out.end(), 0.f);
    return;
  }
  spectrum target;
  analyse(data, cut, target.amplitude);
  double phase = 0;
  reconstruct({target}, phase, ramp{1. / out.size()}, out, hz / rate);
}

void sample_orbit::spectrum::project(const recording& sample, orbit_window cut) noexcept {
  analyse(sample.audio, cut, amplitude);
  window = cut;
  file = sample.id;
  source = sample.audio.data();
}

void sample_orbit::scan::follow(
    const recording& sample, const spectrum& from, bool continuing
) noexcept {
  if (start.matches(sample, from.window)) {
    return;
  }
  if (continuing) {
    // another voice used this workspace between two host buffers.
    start.project(sample, from.window);
  } else {
    start = from;
  }

  const auto at = [&](double t) {
    return orbit_window{
        std::lerp(start.window.centre, end.window.centre, t),
        std::lerp(start.window.radius, end.window.radius, t)
    };
  };
  analyse(sample.audio, at(1. / 3), first);
  analyse(sample.audio, at(2. / 3), second);
}

void sample_orbit::render(
    const recording& sample,
    orbit_window cut,
    const control_values& m,
    const render_slice& slice,
    scan& shared,
    std::span<float> out
) noexcept {
  // pitch and phase are per note. the projections are shared across a chord.
  const playback_rate pitch(sample_hz(m, slice.hz) / slice.rate, m, slice);
  const bool changed = pending || !current.matches(sample, cut);
  if (changed && !shared.end.matches(sample, cut)) {
    shared.end.project(sample, cut);
    shared.start.source = nullptr;
  }

  const bool moving = changed && step >= 0;
  if (step < 0) {
    current = shared.end;
    step = pitch(0);
  }
  const auto smooth = slice.ramp_to(step, pitch.base);
  if (!pitch.glide.empty()) {
    step = pitch(slice.frames - 1);
  }
  const auto speed = [&](unsigned i) { return pitch.glide.empty() ? smooth(i) : pitch(i); };
  if (moving) {
    const bool continuing = pending && slice.elapsed && target == cut;
    const bool linked =
        current.same_file(sample) && (continuing || (!pending && !slice.elapsed));
    const double curve = linked ? overlap(current.window, cut) : 0;
    if (curve) {
      shared.follow(sample, current, continuing);
    }

    const auto& from = curve ? shared.start : current;
    const double elapsed = curve ? slice.elapsed : 0;
    const double scale = 1. / (slice.frames + elapsed + slice.remaining);
    const ramp time{elapsed * scale, scale};
    reconstruct({from, &shared, time, curve}, phase, speed, out);

    // a note event may retarget a ramp mid-flight. keep the sounding levels.
    pending = slice.remaining != 0;
    if (pending) {
      target = cut;
      if (!curve) {
        current.source = nullptr;
      }
      const scan_weights weights(time(slice.frames), curve);
      for (unsigned i = 0; i < partials; ++i) {
        current.amplitude[i] = float(weights.at(from.amplitude[i], shared, i));
      }
    } else {
      current = shared.end;
    }
  } else {
    reconstruct({current}, phase, speed, out);
  }

  remove_bias(out, slice.rate, moving);
}

void sample_orbit::remove_bias(std::span<float> out, double rate, bool moving) noexcept {
  // sustained motion can shift a partial all the way down to dc. leave
  // stationary cycles untouched and let the correction decay on stopping.
  if (moving || std::abs(bias) + std::abs(mean) > 1e-12) {
    const double gain = 1 - std::exp(-signal::tau * 6 / rate);
    for (float& x : out) {
      mean += gain * ((moving ? x : 0) - mean);
      bias += gain * (mean - bias);
      x -= float(bias);
    }
  }
}

} // namespace knf::dsp
