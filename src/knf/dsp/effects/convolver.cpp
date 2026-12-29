#include "knf/dsp/effects/convolver.hpp"
#include "knf/dsp/effects/fir.hpp"
#include "knf/dsp/sinc.hpp"

namespace knf::dsp {
namespace {

// Sixty-four direct taps, three short partitions, then larger ones for
// the body of the recording. The longest read plays one octave down.
constexpr unsigned direct = 64, chunk = 256;
static_assert(port(module_kind::convolve, "pitch")->minimum == -12);
using early = fir_tail<direct, chunk>;
using late = fir_tail<chunk, convolver::capacity>;

struct settings {
  node_id asset;
  double rate, start, length, pitch, fade, reverse;
  bool operator==(const settings&) const = default;
};

double sample(std::span<const float> input, double at, double band) noexcept {
  const double radius = sinc::lobes / band;
  const int first = std::max(0, int(std::ceil(at - radius)));
  const int last = std::min(int(input.size()) - 1, int(at + radius));
  double value = 0;
  for (int j = first; j <= last; ++j) {
    value += input[j] * sinc::weight(j - at, band);
  }
  return value * band;
}

// Match broadband energy. A nearly periodic cut can have much more gain
// on one note. Folding samples into a short FFT measures the response on
// an evenly spaced grid without discarding the tail.
void normalize(std::span<float> cut) noexcept {
  std::array<fft::bin, 1024> spectrum{};
  double energy = 0;
  for (unsigned i = 0; i < cut.size(); ++i) {
    spectrum[i % spectrum.size()].real += cut[i];
    energy += double(cut[i]) * cut[i];
  }
  fft::forward(spectrum);
  double peak = 0;
  for (unsigned i = 0; i <= spectrum.size() / 2; ++i) {
    const auto [a, b] = spectrum[i];
    peak = std::max(peak, double(a) * a + double(b) * b);
  }
  const float gain = float(1. / std::sqrt(std::max({1e-8, energy, peak / 16})));
  for (auto& x : cut) {
    x *= gain;
  }
}

struct impulse {
  static constexpr unsigned limit =
      unsigned(limits::max_rate * .001 * port(module_kind::convolve, "time")->maximum);
  std::array<float, limit> source;
  unsigned size, frames;
  double step, band;

  // Keep only the selected cut. Its asset can be replaced while a new
  // kernel is still being prepared, even in the middle of a feedback loop.
  void set(
      const control_values& m, std::span<const float> input, double input_rate, double rate
  ) noexcept {
    size = frames = 0;
    if (input.empty() || !(input_rate >= limits::min_rate && input_rate <= limits::max_rate)) {
      return;
    }
    const auto first = std::size_t(std::round(m.start() * .01 * (input.size() - 1)));
    const auto length =
        std::max<std::size_t>(1, std::size_t(std::round(m.time() * .001 * input_rate)));
    size = unsigned(std::min(length, input.size() - first));
    const double fade = (size - 1) * m.fade() * .01;
    for (unsigned i = 0; i < size; ++i) {
      double x = input[first + (m.reverse() ? size - 1 - i : i)];
      if (size - 1 - i < fade) {
        x *= signal::smoothstep((size - 1 - i) / fade);
      }
      source[i] = float(x);
    }
    normalize(std::span(source).first(size));
    step = input_rate / rate * std::exp2(m.pitch() / 12);
    band = std::min(1., 1. / step);
    frames = std::min(convolver::capacity, unsigned(std::ceil(size / step)));
  }

  float operator[](unsigned i) const noexcept {
    if (i >= frames) {
      return 0;
    }
    // Preserve the area of the impulse as its sampling rate changes.
    if (step == 1) {
      return source[i];
    }
    return float(sample(std::span(source).first(size), i * step, band) * step);
  }
};

struct kernel {
  impulse cut;
  std::array<float, direct> head;
  early::kernel near;
  late::kernel far;

  void start(const control_values& m, const recording& take, double rate) noexcept {
    cut.set(m, take.audio, take.rate, rate);
    for (unsigned i = 0; i < direct; ++i) {
      head[i] = cut[i];
    }
    near.start(cut.frames);
    far.start(cut.frames);
  }

  void build() noexcept {
    if (!near.complete()) {
      near.add(cut);
    } else if (!far.complete()) {
      far.add(cut);
    }
  }

  bool complete() const noexcept {
    return near.complete() && far.complete();
  }

  fft::bin dot(const fft::bin* x) const noexcept {
    float l = 0, r = 0;
    for (unsigned i = 0; i < direct; ++i) {
      l += head[i] * x[i].real;
      r += head[i] * x[i].imag;
    }
    return {l, r};
  }
};

} // namespace

unsigned convolver::response(
    const control_values& m,
    std::span<const float> input,
    double input_rate,
    double rate,
    std::span<float> output
) noexcept {

  impulse cut;
  cut.set(m, input, input_rate, rate);
  const unsigned n = std::min(cut.frames, unsigned(output.size()));
  for (unsigned i = 0; i < n; ++i) {
    output[i] = cut[i];
  }
  return n;
}

struct convolver::network {
  std::array<kernel, 2> filters;

  early onset;
  late tail;
  std::array<fft::bin, 2 * direct> line;
  settings wanted;
  stereo_levels mix;
  double gain;
  unsigned tick, current;
  bool fresh, pending;
  unsigned fade, duration;

  void reset() noexcept {
    onset.reset();
    tail.reset();
    line.fill({});
    tick = current = 0;
    pending = false;
    fade = 0;
    fresh = true;
  }

  void tune(module_view model, double rate) noexcept {
    if (pending || fade) {
      return;
    }
    const auto& m = model.values;
    const auto& take = drawing_as<recording>(model.drawing);
    const settings next{take.id, rate, m.start(), m.time(), m.pitch(), m.fade(), m.reverse()};
    if (!fresh && wanted == next) {
      return;
    }
    wanted = next;
    filters[fresh ? current : 1 - current].start(m, take, rate);
    duration = chunk * std::max(1u, unsigned(std::round(.005 * rate / chunk)));
    pending = !fresh;
    fresh = false;
  }

  sample_pair step(fft::bin input) noexcept {
    // The first partition must be ready by frame 64, then one by frame
    // 128, one by 192 and a long one every 256 frames. In the gaps we
    // can prepare a replacement without blocking a whole audio callback.
    if (tick % 32 == 16 && pending) {
      filters[1 - current].build();
    }
    if (tick % direct == direct / 2) {
      filters[current].build();
    }

    if (tick % 32 == 24) {
      tail.advance(filters[current].far, tick + 8);
      if (pending || fade) {
        tail.advance(filters[1 - current].far, tick + 8);
      }
    }
    const auto pos = (-tick) & (direct - 1);
    line[pos] = line[pos + direct] = input;
    const auto* x = line.data() + pos;
    auto [l, r] = filters[current].dot(x);
    if (fade) {
      const auto [a, b] = filters[1 - current].dot(x);
      const float fraction = float(duration - fade + tick + 1) / duration;
      l += fraction * (a - l);
      r += fraction * (b - r);
    }
    const auto first = onset.step(tick, input);
    const auto rest = tail.step(tick, input);

    if (++tick % direct == 0) {
      const bool end = tick == chunk;
      if (end) {
        if (fade) {
          fade -= chunk;
          if (!fade) {
            current = 1 - current;
          }
        }
        if (pending && filters[1 - current].complete()) {
          fade = duration;
          pending = false;
        }
        if (pending) {
          filters[1 - current].far.done = 0;
        }
        tick = 0;
      }
      auto& from = filters[current];
      auto* to = fade ? &filters[1 - current] : nullptr;
      const float weight = fade ? float(duration - fade + tick) / duration : 0;
      onset.finish(from.near, to ? &to->near : nullptr, weight, 1.f / duration);
      if (end) {
        tail.finish(from.far, to ? &to->far : nullptr, weight, 1.f / duration);
      }
    }
    return {l + first.real + rest.real, r + first.imag + rest.imag};
  }
};

convolver::convolver() : data(std::make_unique_for_overwrite<network>()) {
  reset();
}

convolver::~convolver() = default;
convolver::convolver(convolver&&) noexcept = default;
convolver& convolver::operator=(convolver&&) noexcept = default;

void convolver::reset() noexcept {
  data->reset();
}

void convolver::run(module_view model, double rate, stereo_block block) noexcept {
  const auto& m = model.values;
  const double level = signal::gain(m.trim());
  const stereo_levels target(m.mix(), level);
  if (data->fresh) {
    data->mix = target;
    data->gain = level;
  }
  data->tune(model, rate);
  const double smooth = signal::response_step(rate, 4);
  for (unsigned i = 0; i < block.left.size(); ++i) {
    data->mix.approach(target, smooth);
    signal::smooth(data->gain, level, smooth);
    block.mix(i, data->step({block.left[i], block.right[i]}), data->mix, data->gain);
  }
}
} // namespace knf::dsp
