#include "knf/dsp/effects/string.hpp"
#include "knf/dsp/block.hpp"
#include "knf/dsp/signal.hpp"

#include <bit>
#include <complex>
#include <numbers>
#include <utility>

namespace knf::dsp {
namespace {

constexpr double attenuation_60db = 3 * std::numbers::ln10;
constexpr double minimum_hz = port(module_kind::string, "tune")->minimum;
constexpr unsigned loop_width = 14;

constexpr unsigned capacity(double rate) noexcept {
  return std::bit_ceil(unsigned(rate / minimum_hz) + loop_width / 2 + 1);
}

struct history {
  const float* mono;
  const float* own;
  unsigned head, filled, separate, mask;

  double read(unsigned delay) const noexcept {
    if (delay > filled) {
      return 0.;
    }
    const auto* data = delay > separate ? mono : own;
    return data[(head - delay) & mask];
  }
};

template <unsigned N> struct tap {
  unsigned first{};
  std::array<double, N> weight{};

  // centred Lagrange interpolation leaves an almost lossless passband.
  // near the bridge use fewer neighbours rather than reading future samples.
  template <unsigned K = N> void place(double delay) noexcept {
    if constexpr (K > 2) {
      if (delay < K / 2 - 1) {
        place<K - 2>(delay);
        return;
      }
    }

    constexpr auto scale = [] {
      std::array<double, K> reciprocal{};
      reciprocal[0] = 1;
      for (unsigned i = 1; i < K; ++i) {
        reciprocal[i] = reciprocal[i - 1] / i;
      }
      std::array<double, K> values{};
      for (unsigned i = 0; i < K; ++i) {
        values[i] = reciprocal[i] * reciprocal[K - 1 - i];
      }
      return values;
    }();

    // each basis polynomial is a prefix times a suffix. no divisions,
    // including at integer delays where all but one weight vanish.
    first = unsigned(delay) + 1 - K / 2;
    const double x = delay - first;
    double product = 1;
    for (unsigned i = 0; i < K; ++i) {
      weight[i] = product;
      product *= x - i;
    }
    product = 1;
    for (unsigned i = K; i > 0; --i) {
      weight[i - 1] *= product * scale[i - 1];
      product *= (i - 1) - x;
    }
    for (unsigned i = K; i < N; ++i) {
      weight[i] = 0;
    }
  }

  using complex = std::complex<double>;

  // polynomial in z^-1 and its first moment, without the integer delay
  std::pair<complex, complex> response(complex z) const noexcept {
    complex value = weight.back(), moment{};
    for (unsigned i = N - 1; i > 0; --i) {
      moment = (moment + value) * z;
      value = value * z + weight[i - 1];
    }
    return {value, moment};
  }

  double read(const history& tape) const noexcept {
    if (first > tape.filled) {
      return 0.;
    }
    const auto i = (tape.head - first - N + 1) & tape.mask;
    double result = 0;
    if (first + N - 1 <= std::min(tape.filled, tape.separate) && i + N - 1 <= tape.mask) {
      const auto* data = tape.own + i;
      for (unsigned j = 0; j < N; ++j) {
        result += weight[j] * data[N - 1 - j];
      }
    } else {
      for (unsigned j = 0; j < N; ++j) {
        result += weight[j] * tape.read(first + j);
      }
    }
    return result;
  }
};

// an impulsive pluck should stay proportional to force. a sustained driver
// can otherwise build up for thousands of periods at exactly the note pitch.
struct energy_limit {
  double step, notch, memory;

  explicit energy_limit(double period) noexcept {
    step = 3.5 / (period + 1.75);
    const double ratio = step / (2 * signal::sine(1 / period));
    notch = ratio * ratio;
    memory = notch / (1 - step);
  }

  double apply(double wave, std::array<double, 4>& state) const noexcept {
    auto& [a, b, c, d] = state;
    a += step * (wave * wave - a);
    b += step * (a - b);

    // a sinusoid's power ripples at twice its frequency. cancel that
    // component in the envelope so the limiter won't modulate the tone.
    const double power = d + notch * (b - c) + memory * (d - c);
    c += step * (b - c);
    d += step * (c - d);

    // the smooth gain approaches unity at low energy, and 1/peak for a loud tone.
    const double limited = wave / std::sqrt(std::sqrt(1 + 4 * power * power));
    const double excess = std::abs(limited) - 1.35;
    if (excess <= 0) {
      return limited;
    }
    return std::copysign(1.35 + excess / std::sqrt(1 + 4 * excess * excess), limited);
  }
};

struct bridge {
  tap<loop_width> loop;
  tap<8> forward, backward;
  energy_limit limit;
  double delay, pole, input;

  void set_loop(const string_tuning& p) noexcept {
    // even during a fast slide, every tap in the feedback path must be in the past.
    delay = std::max(.5 * loop_width, p.period * (1 - p.phase));
    loop.place(delay);

    // evaluate sin(theta + omega) as an increment of sin(theta) for long
    // bass strings where the two values can be almost indistinguishable.
    const auto [s, c] = signal::sine.quadrature(p.phase);
    const auto [h, k] = signal::sine.quadrature(.5 / p.period);
    pole = p.radius * s / (s + 2 * h * (k * c - h * s));
    input = (1 - pole) * p.feedback;
  }

  void set_pick(const string_tuning& p) noexcept {
    // symmetric taps around a quarter period vary the harmonic balance
    // without pulling the fundamental sharp or flat as the pick moves.
    forward.place(p.period * (.25 - .5 * p.pick));
    backward.place(p.period * (.25 + .5 * p.pick));
  }

  explicit bridge(const string_tuning& p) noexcept : limit(p.period) {
    set_loop(p);
    set_pick(p);
  }

  void move(string_tuning& now, const string_tuning& target, double amount) noexcept {
    const auto slide = [&](double& x, double goal, double speed) {
      const double step = (goal - x) * amount;
      x = std::abs(x - goal) < 1e-10 ? goal : x + std::clamp(step, -speed, speed);
    };

    // keep both taps moving forward through history, even for octave jumps.
    const bool retune = now.period != target.period;
    if (retune) {
      slide(now.period, target.period, .45);
      limit = energy_limit(now.period);
    }
    if (retune || now.phase != target.phase || now.radius != target.radius ||
        now.feedback != target.feedback) {
      slide(now.phase, target.phase, .25 / now.period);
      now.phase = std::min(now.phase, .25 - .5 / now.period);
      signal::smooth(now.radius, target.radius, amount);
      signal::smooth(now.feedback, target.feedback, amount);
      set_loop(now);
    }
    if (retune || now.pick != target.pick) {
      slide(now.pick, target.pick, .35 / now.period);
      set_pick(now);
    }
    signal::smooth(now.mix, target.mix, amount);
  }
};

// a fourth-order Butterworth at 0.4 cycles/sample keeps near-Nyquist
// drivers out of the nonlinear power detector. only filter the excitation.
double bandlimit(double input, std::array<double, 4>& state) noexcept {
  auto& [a, b, c, d] = state;
  const auto stage = [](double x, double& u, double& v, double p, double q) {
    const double source = .25 * (1 + p + q) * x;
    const double y = source + u;
    u = 2 * source - p * y + v;
    v = source - q * y;
    return y;
  };
  const double mid = stage(input, a, b, 1.0485995763626115, .2961403575616695);
  return stage(mid, c, d, 1.3209134308194261, .6327387928852765);
}

} // namespace

string_tuning::string_tuning(const control_values& m, double key, double rate) noexcept {
  const double hz = m.tune() * std::exp2((key - 60) * m.key() / 1200);
  period = rate / std::clamp(hz, minimum_hz, std::min(18000., rate / 8));
  pick = m.position() * .01;
  mix = m.mix() * .01;

  // set the radius and angle of the decaying pole. changing brightness
  // then changes the delay and low-pass together, without retuning the note.
  const double loss = attenuation_60db * 1000 / (rate * m.decay());
  const double damp = .96 * m.damp() * m.damp() * .0001;
  const double half = signal::pi / period;
  const double angle =
      std::max(0., std::acos(std::cos(half) * std::exp(-loss * period * damp)) - half);
  phase = angle / signal::tau;
  radius = std::exp(-loss);

  const double amplitude = std::exp(-loss * period * (1 - phase));
  const double denominator = std::sin(2 * half + angle) - radius * std::sin(angle);
  feedback = std::min(1., amplitude * std::sin(2 * half) / denominator);
}

string_partial string_tuning::partial(unsigned number, double rate) const noexcept {
  if (!number || number >= period * .5) {
    return {};
  }
  const bridge path(*this);
  const double turns = signal::tau * number;
  const double angle = (turns - signal::tau * phase) / path.delay;
  if (angle >= signal::pi + signal::pi / path.delay) {
    return {};
  }
  std::complex<double> pole{std::log(radius), angle};

  // find the natural ringing modes of the actual loop, including fractional
  // delay loss. Newton's method on log gain and phase avoids raising z to
  // thousands of samples of delay. this runs only for the drawing.
  for (unsigned i = 0; i < 8; ++i) {
    const auto z = std::exp(-pole);
    const auto [value, moment] = path.loop.response(z);
    const auto low = 1. - path.pole * z;
    const auto correction = std::exp((path.delay - path.loop.first) * pole);
    auto residual = std::log(path.input * value * correction / low) - path.delay * pole;
    residual.imag(residual.imag() + turns);
    if (std::norm(residual) < 1e-18) {
      if (pole.real() >= 0 || pole.imag() <= 0 || pole.imag() >= signal::pi ||
          std::abs(pole.imag() - angle) > signal::pi / path.delay) {
        return {};
      }
      const auto pickup = [&](const auto& tap) {
        return std::polar(1., -pole.imag() * tap.first) *
               tap.response(std::polar(1., -pole.imag())).first;
      };
      const double hz = pole.imag() * rate / signal::tau;
      const double decay = -attenuation_60db * 1000 / (rate * pole.real());
      return {hz, .5 * std::abs(pickup(path.forward) - pickup(path.backward)), decay};
    }
    const auto delay = double(path.loop.first) + moment / value + path.pole * z / low;
    pole += residual / delay;
  }
  return {};
}

string_state::string_state()
    : line(std::make_unique_for_overwrite<float[]>(2 * capacity(maximum_rate))) {}

void string_state::reset() noexcept {
  // valid ages restart at zero. stale samples are never read.
  head = filled = separate = 0;
  sides = {};
  tail_ms = 0;
}

void string_state::run(
    const control_values& m,
    double key,
    double rate,
    std::span<float> left,
    std::span<float> right
) noexcept {
  // reserve at preparation, but only touch the pages needed at the host rate.
  const auto length = capacity(rate);
  if (length != size) {
    reset();
    size = length;
  }

  const string_tuning target(m, key, rate);
  if (!filled) {
    current = target;
  }
  tail_ms = m.decay();

  const bool stereo = !right.empty();
  if (stereo && !separate) {
    // both channels read the same older samples until their own histories fill.
    sides[1] = sides[0];
  }

  const double amount = current == target ? 0 : 1 - std::exp(-1 / (.003 * rate));
  bridge connection(current);
  const auto process = [&](unsigned side, double input) {
    auto& c = sides[side];
    auto* data = line.get() + side * size;
    const history tape{line.get(), data, head, filled, side ? separate : filled, size - 1};
    const double delayed = connection.loop.read(tape);
    c.low = connection.pole * c.low + connection.input * delayed;

    const double incident = bandlimit(input, c.band) + c.low;
    const double wave = connection.limit.apply(incident, c.power);
    data[head] = std::abs(wave) < 1e-30 ? 0.f : float(wave);

    const double pickup = .5 * (connection.forward.read(tape) - connection.backward.read(tape));
    return float((1 - current.mix) * input + current.mix * pickup);
  };

  for (unsigned i = 0; i < left.size(); ++i) {
    if (amount) {
      connection.move(current, target, amount);
    }
    left[i] = process(0, left[i]);
    if (stereo) {
      right[i] = process(1, right[i]);
    }
    head = (head + 1) & (size - 1);
    filled = std::min(size - 1, filled + 1);
    separate = stereo ? std::min(size - 1, separate + 1) : 0;
  }

  // a bus can stay alive long after the last note.
  const auto settle = [](double& value) {
    if (std::abs(value) < 1e-60) {
      value = 0;
    }
  };
  for (auto& side : sides) {
    settle(side.low);
    std::for_each(side.power.begin(), side.power.end(), settle);
    std::for_each(side.band.begin(), side.band.end(), settle);
  }
}

} // namespace knf::dsp
