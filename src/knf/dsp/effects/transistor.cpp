#include "knf/dsp/effects/transistor.hpp"
#include "knf/dsp/effects/ladder.hpp"
#include "knf/dsp/effects/transistor_return.hpp"

namespace knf::dsp {
namespace {

double root(double x) noexcept {
  return std::sqrt(x);
}

double peak(double x, double y) noexcept {
  return std::max(x, y);
}

#if defined(__clang__) || defined(__GNUC__)
using pair_value = double __attribute__((vector_size(16)));

pair_value root(pair_value x) noexcept {
  return pair_value{std::sqrt(x[0]), std::sqrt(x[1])};
}

double peak(double x, pair_value y) noexcept {
  return std::max(x, std::max(y[0], y[1]));
}
#endif

template <typename Value> struct conductance {
  Value numerator, denominator;
};

// average the differential pair over a local ramp with triangular weights.
// the second primitive is x * sqrt(x*x + 2.25) / 2. its divided difference
// below stays accurate even at zero level and zero slope.
template <typename Value> conductance<Value> pair_gain(Value x, Value slope) noexcept {
  const Value left = x - slope;
  const Value right = x + slope;
  const Value a = root(2.25 + left * left);
  const Value b = root(2.25 + x * x);
  const Value c = root(2.25 + right * right);
  const Value product = (a + b) * (b + c);
  return {3 * product + slope * slope - 4 * x * x, (a + c) * product};
}

template <typename Value> using stages = std::array<Value, 4>;
template <typename Value> using capacitors = std::array<Value, 6>;

struct ladder {
  transistor_return path;
  double drive, g, slope_scale, cells;
  double scale, first, second, knee;
  double amount{}, weight{}, correction{}, pull{};
  double coupling{}, headroom{}, slope_gain{};
  unsigned tap;
  double loss = 1, cell_peak = 0;

  ladder(const control_values& m, double start) noexcept : path(m) {
    drive = ladder_drive(m);
    knee = 4 / (drive * drive);
    cells = .2 + .01 * m.cells();
    scale = drive * drive * cells * cells / 15;
    tap = ladder_tap(m);

    const double drive_limit = drive * transistor_return::level * path.damping;
    headroom = drive_limit * drive_limit;
    if (std::max(start, m.feedback()) > catalog::resonance_onset) {
      pull = path.pull(cells);
    }
    move(start);
  }

  void move(double value) noexcept {
    amount = path.send(value);
    weight = path.blend(amount);
    const double relative = value / catalog::resonance_onset;
    correction = relative > 1 ? (relative * relative - 1) * pull : 0;
  }

  void tune(double cutoff) noexcept {
    g = transistor_return::prewarp(cutoff, weight) * (1 + correction);
    const double feedback = path.feedback;
    const double extra = std::max(0., feedback - amount - 4);
    if (extra) {
      // account for the load shared with the coupled return while ringing.
      const double depth = cells * cells;
      const double warp = g * g * (26 - 128 * g * g * depth);
      const double load = amount * (3 + .5 * depth + 11 / path.damping - 1.35 * extra);
      g *= 1 + depth * extra / (19 + 8 * extra + warp - load);
    }
    if (amount) {
      coupling = 1 / (1 + g * (path.damping + g));
      slope_gain = 2 / (1 + g * g);
    }
    slope_scale = feedback * 2 * g / (1 + g * g);
    first = 12 - 3 * g;
    second = 36 + 6 * g;
  }

  template <bool coupled, typename Value>
  Value step(capacitors<Value>& state, Value input, Value slope, Value curvature) noexcept {
    // central differences underestimate the rate at a steep crossing.
    // fit the local bend against the first alias band. the correction
    // fades at low levels and cannot reverse the slope.
    const Value power =
        knee + input * input + .15625 * slope * slope + .5 * curvature * curvature;
    slope *= 1 + .625 * input * curvature / power;

    // estimate the return energy at the predicted fourth-cell voltage.
    // the limiter can run in parallel with the four cell tangents.
    Value send{};
    if constexpr (coupled) {
      const Value voltage = state[3] + g * (state[2] - state[3]);
      const Value band = coupling * (state[4] + g * (voltage - state[5]));
      const Value low = state[5] + g * band;
      const Value energy = band * band + transistor_return::squared * low * low;
      send = amount * path.damping / root(1 + headroom * energy);
    }

    // one tangent per cell at its stored voltage. the [3/2] Padé current
    // s*(1+t)/(1+6t) keeps a positive slope even under extreme drive.
    stages<Value> offset, gain;
    for (unsigned i = 0; i < 4; ++i) {
      const Value s = state[i];
      const Value t = scale * s * s;
      cell_peak = peak(cell_peak, t);
      const Value inverse = 1 / (1 + g + t * (first + second * t));
      offset[i] = s * (1 + t) * (1 + 6 * t) * inverse;
      gain[i] = g * (1 + t * (6 * t - 3)) * inverse;
    }

    // each current is affine in the input current. compose all four
    // before solving the feedback, with no delay inside the loop.
    for (unsigned i = 1; i < 4; ++i) {
      offset[i] += gain[i] * offset[i - 1];
      gain[i] *= gain[i - 1];
    }

    // use the fourth capacitor current to estimate the slope of the
    // feedback signal. this matters near a strongly resonating cutoff.
    Value delta = input - path.feedback * offset[3];
    Value gradient = slope - slope_scale * (offset[2] - offset[3]);
    Value feedback = Value{} + path.feedback;
    if constexpr (coupled) {
      // include the return in the same instantaneous solve as resonance.
      const Value band = coupling * (state[4] + g * (offset[3] - state[5]));
      delta += send * band;
      gradient += send * slope_gain * (band - state[4]);
      feedback -= send * (coupling * g);
    }

    const auto [numerator, denominator] = pair_gain(drive * delta, drive * gradient);
    const Value source = delta * numerator / (denominator + feedback * gain[3] * numerator);
    loss = peak(loss, denominator / numerator);

    stages<Value> current;
    for (unsigned i = 0; i < 4; ++i) {
      current[i] = offset[i] + gain[i] * source;
    }

    Value previous = source;
    for (unsigned i = 0; i < 4; ++i) {
      state[i] += 2 * g * (previous - current[i]);
      previous = current[i];
    }
    if constexpr (coupled) {
      const Value band = coupling * (state[4] + g * (current[3] - state[5]));
      state[4] = 2 * band - state[4];
      state[5] += 2 * g * band;
    }
    return current[tap];
  }
};

using point = oversampler_4x::point;

template <bool coupled, std::size_t n>
std::array<double, n> solve(
    ladder& filter, auto& sides, const std::array<point, n>& input
) noexcept {
  std::array<double, n> out;
  for (unsigned ch = 0; ch < n; ++ch) {
    const auto [x, slope, curvature] = input[ch];
    out[ch] = filter.step<coupled>(sides[ch].circuit.state, x, slope, curvature);
  }
  return out;
}

#if defined(__clang__) || defined(__GNUC__)
// the two feedback solves are independent. pack matching capacitors
// for the same arithmetic at full precision in both channels.
template <bool coupled>
std::array<double, 2> solve(
    ladder& filter, auto& sides, const std::array<point, 2>& input
) noexcept {
  auto& left = sides[0].circuit.state;
  auto& right = sides[1].circuit.state;
  capacitors<pair_value> state;
  constexpr unsigned count = coupled ? 6 : 4;
  for (unsigned i = 0; i < count; ++i) {
    state[i] = pair_value{left[i], right[i]};
  }

  const pair_value x{input[0].value, input[1].value};
  const pair_value slope{input[0].slope, input[1].slope};
  const pair_value curvature{input[0].curvature, input[1].curvature};
  const auto y = filter.step<coupled>(state, x, slope, curvature);
  for (unsigned i = 0; i < count; ++i) {
    left[i] = state[i][0];
    right[i] = state[i][1];
  }
  return {y[0], y[1]};
}
#endif

} // namespace

void transistor_state::run(
    const control_values& m,
    cutoff_motion pitch,
    filter_audio audio,
    filter_peaks& peaks,
    double rate,
    bool gated
) noexcept {
  const double target = m.feedback();
  const double start = return_level.value_or(target);
  const double travel = start == target ? 0 : 1 - std::exp(-2000 / rate);
  ladder filter(m, start);
  filter.tune(pitch.base);

  const auto step = [&](const auto& points, std::optional<double> at) {
    if (at) {
      filter.tune(*at);
    }
    return filter.amount ? solve<true>(filter, sides, points)
                         : solve<false>(filter, sides, points);
  };
  const auto process = [&](const auto& input, filter_mix balance) {
    if (return_level != target) {
      if (return_level) {
        signal::smooth(*return_level, target, travel);
      } else {
        return_level = target;
      }
      if (*return_level == 0) {
        for (auto& side : sides) {
          side.circuit.state[4] = side.circuit.state[5] = 0;
        }
      }
      filter.move(*return_level);
      if (!pitch.connected()) {
        filter.tune(pitch.base);
      }
    }
    return oversample(*this, input, pitch, balance, step);
  };

  const double gain = ladder_gain(m, filter.path.feedback);
  resonate(
      *this,
      audio,
      pitch,
      {gain, m.mix() * .01, signal::switch_step(rate)},
      gated ? 0 : rate,
      process
  );
  const double cells = (1 + 6 * filter.cell_peak) / (1 + filter.cell_peak);
  peaks.include({filter.loss * filter.loss - 1, cells * cells - 1});
}

std::complex<double> transistor_response(
    const control_values& m, double frequency, double cutoff
) noexcept {
  const transistor_return path(m);
  // the linear response has a pole at either onset. show the limiting
  // peak from the stable side at the pitch of the sustained note.
  const double raw = path.send(m.feedback());
  const double amount = raw < path.onset ? raw : path.onset - .001;
  const double feedback = path.feedback - amount;
  const double scale = feedback < 4 ? 1 : 3.999 / feedback;
  const double g = transistor_return::prewarp(cutoff, path.blend(raw));
  return ladder_gain(m, path.feedback) * oversampler_4x::response(frequency, [&](double f) {
           const double ratio = std::tan(signal::pi * f) / g;
           const std::complex<double> s{0., ratio};
           const auto loop = path.damping * s / (1. + s * (path.damping + s));
           return ladder_transfer(
               ratio, scale * (path.feedback - amount * loop), ladder_tap(m)
           );
         });
}

} // namespace knf::dsp
