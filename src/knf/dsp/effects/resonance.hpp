#pragma once

#include "knf/dsp/effects/cutoff.hpp"
#include "knf/dsp/effects/halfband.hpp"
#include "knf/dsp/effects/wet_meter.hpp"

#include <array>
#include <limits>
#include <optional>
#include <span>

namespace knf::dsp {

inline constexpr double resonance_tail_ms = 64;

// a voice can widen while a filter rings. both sides share the control
// clock, but the two signal histories stay independent.
struct filter_audio {
  std::span<float> left, right{};
  cutoff_sweeps* sweeps{};
  wet_meter* levels{};

  void visit(auto&& run) const noexcept {
    if (right.empty()) {
      run(std::array{left});
    } else {
      run(std::array{left, right});
    }
  }

  void apply(auto& sides, auto&& advance, auto&& step) const noexcept {
    visit([&](auto channels) {
      for (unsigned i = 0; i < left.size(); ++i) {
        advance(i);
        for (unsigned ch = 0; ch < channels.size(); ++ch) {
          auto& x = channels[ch][i];
          x = float(step(sides[ch], x));
        }
      }
    });
  }

  void process(
      auto& sides, cutoff_motion pitch, auto&& tune, auto&& step, bool moving = false
  ) const noexcept {
    const auto advance = [&](unsigned) {
      const bool moved = pitch.advance();
      if (pitch.connected()) {
        tune(pitch.tune(pitch.next()));
      } else if (moved || moving) {
        tune(pitch.base);
      }
    };
    apply(sides, advance, step);
  }
};

// peak inverse power gain minus unity. no logarithms in the signal path.
struct filter_peaks {
  double input{}, cells{};
  cutoff_range range{};

  void include(filter_peaks other) noexcept {
    input = std::max(input, other.input);
    cells = std::max(cells, other.cells);
    range.include(other.range);
  }
};

template <std::size_t N> struct resonant_filter {
  std::array<double, N> state{};
  unsigned quiet{};

  static constexpr auto asleep = std::numeric_limits<unsigned>::max();

  bool sleeping() const noexcept {
    return quiet == asleep;
  }

  double energy() const noexcept {
    double result = 0;
    for (double x : state) {
      result += x * x;
    }
    return result;
  }

  // remove energy from the loop itself, so it cannot reappear on a new note.
  void release(double before, double idle_rate) noexcept {
    const double after = energy();
    const double limit = after > before ? std::sqrt(before / after) : 1;
    const double release = limit * (1 - 660 / idle_rate);
    for (double& x : state) {
      x *= release;
    }
  }
};

struct oversampled_filter {
  using sampler = oversampler_4x;
  sampler::side_input modulator;
  filter_ramp<ramp_scale::linear> mix_amount, wet_gain;
};

struct filter_mix {
  double gain, amount, step;
  bool converted;
  wet_meter* levels{};
};

// an excited side can ring while its neighbour is already silent. limit
// the energy of each tail separately, even as they share cutoff motion.
template <class Filter>
void resonate(
    Filter& filter,
    filter_audio audio,
    cutoff_motion& pitch,
    const control_values& settings,
    double rate,
    bool gated,
    auto&& process
) noexcept {
  // the converter belongs to this connection. a different source starts clean.
  if (pitch.detached) {
    filter.modulator = {};
  }
  const double target = settings.mix() * .01;
  filter.mix_amount.set(target, rate);
  filter.wet_gain.set(signal::gain(settings.trim()), rate);
  const double step = signal::switch_step(rate);

  const double idle_rate = gated ? 0 : rate;
  // the note's amp will end the sound when idle_rate is zero.
  const auto hold = unsigned(idle_rate * .04);
  const auto stop = unsigned(idle_rate * resonance_tail_ms * .001);

  audio.visit([&]<std::size_t n>(const std::array<std::span<float>, n>& lanes) {
    using frame = std::array<double, n>;
    for (unsigned i = 0; i < audio.left.size(); ++i) {
      frame input{}, energy{};
      bool awake = false;
      for (unsigned ch = 0; ch < n; ++ch) {
        auto& side = filter.sides[ch];
        auto& circuit = side.circuit;
        const double value = lanes[ch][i];
        if (!stop || std::abs(value) >= 1e-7) {
          circuit.quiet = 0;
        } else if (!circuit.sleeping() && ++circuit.quiet >= stop) {
          side = {};
          circuit.quiet = circuit.asleep;
        }
        if (circuit.sleeping()) {
          lanes[ch][i] = float((1 - target) * value);
          continue;
        }
        awake = true;
        input[ch] = value;
        if (circuit.quiet > hold) {
          energy[ch] = circuit.energy();
        }
      }
      if (!awake) {
        // forget shared control history when the last channel goes to sleep.
        pitch.sleep();
        filter.mix_amount.sleep();
        filter.wet_gain.sleep();
        if constexpr (requires { filter.sleep(); }) {
          filter.sleep();
        }
        // the driver follows the note clock, even if the resonator
        // wakes partway through a block after a long silence.
        if (pitch.connected()) {
          filter.modulator.up(pitch.next());
        }
        continue;
      }
      // both channels hear one move. parallel dry paths start their converter
      // fade on the edit itself, even while the wet level is still moving.
      const filter_mix mix{
          filter.wet_gain.next(), filter.mix_amount.next(), step, target > 0, audio.levels
      };
      const auto wet = process(input, mix);
      for (unsigned ch = 0; ch < n; ++ch) {
        auto& circuit = filter.sides[ch].circuit;
        if (circuit.sleeping()) {
          continue;
        }
        lanes[ch][i] = float(wet[ch]);
        if (circuit.quiet > hold) {
          circuit.release(energy[ch], idle_rate);
        }
      }
    }
    for (unsigned ch = 0; ch < n; ++ch) {
      for (double& value : filter.sides[ch].circuit.state) {
        clear_tiny(value);
      }
      filter.sides[ch].clear_tiny_values();
    }
  });
  filter.modulator.clear_tiny_values();
}

// interpolate driver voltage before converting to pitch. tune each
// substep once, then solve both circuits at that same frequency.
template <typename Filter, std::size_t n>
std::array<double, n> oversample(
    Filter& filter,
    const std::array<double, n>& input,
    cutoff_motion& pitch,
    filter_mix mix,
    auto&& step
) noexcept {
  using sampler = typename Filter::sampler;
  using point = typename sampler::point;
  using window = typename sampler::window;
  constexpr unsigned factor = sampler::factor;
  std::array<window, n> source;
  for (unsigned ch = 0; ch < n; ++ch) {
    source[ch] = filter.sides[ch].oversample.up(input[ch]);
  }

  const bool moved = pitch.advance();
  const bool moving = pitch.connected();
  const auto movement = moving ? filter.modulator.up(pitch.next()) : window{};

  std::array<typename sampler::frame, n> wet;
  for (unsigned phase = 0; phase < factor; ++phase) {
    std::array<point, n> points;
    for (unsigned ch = 0; ch < n; ++ch) {
      points[ch] = source[ch][phase];
    }
    std::optional<double> at;
    if (moving) {
      at = pitch.tune(movement[phase]);
    } else if (moved && !phase) {
      at = pitch.base;
    }
    const auto result = step(points, at);
    for (unsigned ch = 0; ch < n; ++ch) {
      // mix at the circuit input's phase, before decimation.
      const double dry = points[ch].value;
      if (mix.levels) {
        mix.levels->sample(dry, mix.gain * result[ch]);
      }
      wet[ch][phase] = mix.amount * mix.gain * result[ch] + (1 - mix.amount) * dry;
    }
  }

  std::array<double, n> out;
  for (unsigned ch = 0; ch < n; ++ch) {
    auto& converter = filter.sides[ch].oversample;
    out[ch] = converter.finish(input[ch], wet[ch], mix.converted, mix.step);
  }
  return out;
}

} // namespace knf::dsp
