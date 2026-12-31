#include "knf/dsp/effects/transistor.hpp"
#include "knf/dsp/effects/driven_ladder.hpp"
#include "knf/dsp/effects/transistor_return.hpp"

namespace knf::dsp {
namespace {

using driven_ladder::solve;

template <typename Value> using stages = std::array<Value, 4>;

struct ladder {
  transistor_return path;
  driven_ladder::junctions junctions;
  double g, crossing_gain, slope_scale, first, second;
  double amount{}, weight{}, correction{}, ring_power{};
  double coupling{}, headroom{}, slope_gain{};
  ladder_output output;
  ladder_bass bass;

  ladder(const control_values& m, double start) noexcept : path(m), junctions(m) {
    move(start);
  }

  void move(double value) noexcept {
    const double drive_limit = transistor_return::level * path.damping;
    headroom = drive_limit * drive_limit;
    amount = path.send(value);
    weight = path.blend(amount);
    const double relative = value / catalog::resonance_onset;
    correction = relative > 1 ? (relative * relative - 1) * path.pull(junctions.cells) : 0;

    // estimate the free swing at the last tap from the excess gain
    // of the active mode. the lower mode uses the coupled return.
    const double upper = .05 * (path.feedback - amount - 4);
    const double lower = .55 * (relative - 1);
    ring_power = std::max({0., upper, lower});
  }

  void tune(double cutoff) noexcept {
    const double clock = transistor_return::prewarp(cutoff, weight);
    bass.tune(clock * path.anchor(weight));
    g = clock * (1 + correction);
    const double feedback = path.feedback;
    const double extra = std::max(0., feedback - amount - 4);
    if (extra) {
      // account for the load shared with the coupled return while ringing.
      const double depth = junctions.cells * junctions.cells;
      const double warp = g * g * (26 - 128 * g * g * depth);
      const double load = amount * (3 + .5 * depth + 11 / path.damping - 1.35 * extra);
      g *= 1 + depth * extra / (19 + 8 * extra + warp - load);
    }
    if (amount) {
      coupling = 1 / (1 + g * (path.damping + g));
      slope_gain = 2 / (1 + g * g);
    }
    crossing_gain = feedback / (1 + g);
    slope_scale = feedback * 2 * g / (1 + g * g);
    first = 12 - 3 * g;
    second = 36 + 6 * g;
  }

  template <typename Value, std::size_t count>
  Value step(
      std::span<Value, count> state, Value input, Value slope, Value curvature
  ) noexcept {
    constexpr bool coupled = count == 6;

    // feedback moves the pair's zero crossing. use the fourth cell's
    // linear offset here so the bend can run alongside the full solve.
    const Value crossing = input - crossing_gain * state[3];
    slope = junctions.pair.slope(crossing, slope, curvature, .625, .15625);

    // estimate the return energy at the predicted fourth-cell voltage.
    // the limiter can run in parallel with the four cell tangents.
    Value send{};
    if constexpr (coupled) {
      const Value voltage = state[3] + g * (state[2] - state[3]);
      const Value band = coupling * (state[4] + g * (voltage - state[5]));
      const Value low = state[5] + g * band;
      const Value energy = band * band + transistor_return::squared * low * low;
      send = amount * path.damping / driven_ladder::root(1 + headroom * energy);
    }

    // one tangent per cell at its stored voltage.
    stages<Value> offset, gain;
    for (unsigned i = 0; i < 4; ++i) {
      const Value s = state[i];
      const Value t = junctions.load(s);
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

    const Value source = junctions.pair.excite(delta, gradient, feedback * gain[3]);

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
    return output.buffered(current[1], current[2], current[3]);
  }
};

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
  motion.set(m, filter.path.feedback, rate);
  cells.set(filter.junctions.cells, rate);
  filter.tune(pitch.base);

  const auto step = [&](const auto& points, std::optional<double> at) {
    if (at) {
      filter.tune(*at);
    }
    const auto wet =
        filter.amount ? solve<6>(filter, sides, points) : solve<4>(filter, sides, points);
    return filter.bass.apply(sides, wet);
  };
  const driven_ladder::input_gain level(m, rate);
  const auto process = [&](const auto& input, filter_mix balance) {
    const auto control = motion.next(balance.gain);
    const bool cells_changed = filter.junctions.set(cells.next());
    balance.gain = control.gain;
    filter.bass.set(control.balance);
    filter.output = {control.tap, control.loop};
    const bool feedback_changed = filter.path.feedback != control.loop;
    const bool return_changed = return_level != target;
    if (feedback_changed) {
      filter.path.set_feedback(control.loop);
    }
    if (return_changed) {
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
    }
    if (return_changed || feedback_changed || (cells_changed && filter.ring_power)) {
      filter.move(*return_level);
      if (!pitch.connected()) {
        filter.tune(pitch.base);
      }
    }

    // on the coupled mode the cells move at a quarter of the clock.
    const double motion_scale = 1 + filter.weight * (1 / transistor_return::squared - 1);
    for (unsigned i = 0; i < input.size(); ++i) {
      level.approach(sides[i], filter.ring_power, motion_scale);
    }
    return oversample(*this, input, pitch, balance, step);
  };

  resonate(*this, audio, pitch, m, rate, gated, process);
  peaks.include(filter.junctions.peaks());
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
  const double g = path.tuning(cutoff, m.feedback());
  const ladder_output output(m.poles(), path.feedback);
  const double anchor = path.anchor(path.blend(raw));
  return ladder_gain(m, path.feedback) * oversampler_4x::response(frequency, [&](double f) {
           const double ratio = std::tan(signal::pi * f) / g;
           const std::complex<double> s{0., ratio};
           const auto loop = path.damping * s / (1. + s * (path.damping + s));
           return ladder_bass::response(m, path.feedback, ratio / anchor) *
                  ladder_transfer(ratio, scale * (path.feedback - amount * loop), output);
         });
}

} // namespace knf::dsp
