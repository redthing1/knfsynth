#include "knf/dsp/effects/snare.hpp"
#include "knf/dsp/effects/effect.hpp"
#include "knf/dsp/effects/halfband.hpp"
#include "knf/dsp/effects/lagrange.hpp"
#include "knf/dsp/effects/state_variable.hpp"
#include "knf/dsp/signal.hpp"

#include <algorithm>
#include <bit>
#include <cmath>
#include <utility>

namespace knf::dsp {
namespace {

constexpr unsigned count = limits::strands;

// low to high. a different contact point on each wire separates the
// return times even when all the wires are tuned in unison.
struct strand {
  double detune, point, clearance;
};

constexpr std::array<strand, count> layout{
    {{-1, .327, 4.5},
     {-.74, .465, 1.2},
     {-.39, .258, 6.1},
     {-.18, .397, 2.3},
     {.14, .289, 3.4},
     {.46, .441, 7.2},
     {.68, .359, 0},
     {1, .244, 5.3}}
};

constexpr double width = .62;

unsigned oversampling(double rate) noexcept {
  return rate < 64000 ? 2u : 1u;
}

unsigned capacity(double clock) noexcept {
  constexpr auto minimum = port(module_kind::snare, "tune")->minimum;
  return std::bit_ceil(unsigned(clock * std::exp2(width) / minimum) + 4);
}

struct tape {
  float* data;
  unsigned mask, head, valid, separate;

  tape end(unsigned index) const noexcept {
    // the two channels of a rail are adjacent in storage.
    return {data + 2 * index * (mask + 1), mask, head, valid, separate};
  }

  double read(const lagrange_tap<4>& tap, unsigned sample) const noexcept {
    const auto index = head + sample - tap.first;
    const auto* line = data;
    if (tap.first + 3 > std::min(valid, separate) + sample) {
      // after widening a mono path, older samples are still on the left.
      double value = 0;
      for (unsigned k = 0; k < 4 && tap.first + k <= valid + sample; ++k) {
        const auto* source = tap.first + k <= separate + sample ? line : line - (mask + 1);
        value += tap.weight[k] * source[(index - k) & mask];
      }
      return value;
    }
    double value = 0;
    for (unsigned k = 0; k < 4; ++k) {
      value += tap.weight[k] * line[(index - k) & mask];
    }
    return value;
  }

  void write(unsigned sample, double value) noexcept {
    data[(head + sample) & mask] = std::abs(value) < 1e-25 ? 0.f : float(value);
  }
};

struct loss {
  double delay, amount;

  explicit loss(double rate) noexcept {
    // equalise the width of a reflected pulse across sample rates.
    const double ratio = rate / 96000;
    delay = std::sqrt(.25 + .15 * ratio * ratio) - .5;
    amount = 1 / (1 + delay);
  }
};

struct rail {
  lagrange_tap<4> tap;
  double last{};

  double reflect(const tape& line, unsigned at, double gain, double amount) noexcept {
    last += amount * (line.read(tap, at) - last);
    return -gain * last;
  }
};

struct tuning {
  double period{}, gap{}, impact{}, attenuation{}, near_gain{}, far_gain{};

  bool operator==(const tuning&) const = default;

  void shift(const tuning& target, double step) noexcept {
    // keep a moving reflection point slower than the travelling wave.
    const auto delta = std::clamp(step * (target.period - period), -.4, .4);
    period = std::abs(target.period - period) < 1e-8 ? target.period : period + delta;
    signal::smooth(gap, target.gap, step);
    signal::smooth(impact, target.impact, step);
    signal::smooth(attenuation, target.attenuation, step);
    signal::smooth(near_gain, target.near_gain, step);
    signal::smooth(far_gain, target.far_gain, step);
  }
};

struct setup {
  double follow, slew, gain;
  loss reflection;
  state_variable_stage radiation;
  std::array<tuning, count> strands;

  setup(const control_values& m, double clock) noexcept
      : follow(1 - std::exp(-signal::tau * 5700 / clock)),
        slew(signal::response_step(clock, 3)), gain(clock / (2600 * std::sqrt(double(count)))),
        reflection(clock), radiation(std::tan(signal::pi * 1600 / clock), std::numbers::sqrt2) {
    const double decay = -std::log(1000.) / (clock * m.decay() * .001);
    const double stiffness = 550 * std::exp2(.05 * m.bite());
    const double impact = 1 - std::exp(-signal::tau * stiffness / clock);
    for (unsigned i = 0; i < count; ++i) {
      const wire_position at(m, i);
      const double period = clock / at.hz;
      const double point = layout[i].point;
      const double round_trip = decay * period;
      strands[i] = {
          period,
          signal::gain(at.gap_db),
          impact,
          std::exp(decay),
          std::exp(round_trip * point),
          std::exp(round_trip * (1 - point))
      };
    }
  }
};

struct vibration {
  unsigned frames, outlet;
  std::array<double, 2 * quantum> head, sum{}, energy{}, solo;

  void add(unsigned wire, unsigned sample, double movement) noexcept {
    sum[sample] += movement;
    energy[sample] += movement * movement;
    if (outlet == wire + 2) {
      solo[sample] = movement;
    }
  }
};

struct wire {
  rail close, distant;
  tuning current;
  double height{};

  void place(double point, double delay) noexcept {
    // a cubic read needs at least one complete sample behind the writer.
    close.tap.place(std::max(2., point * current.period - delay));
    distant.tap.place(std::max(2., (1 - point) * current.period - delay));
  }

  double play(unsigned index, tape lines, const setup& model, vibration& signal) noexcept {
    const auto& target = model.strands[index];
    const auto point = layout[index].point;
    const auto& reflection = model.reflection;
    auto a = lines.end(2 * index);
    auto b = lines.end(2 * index + 1);
    if (!current.period) {
      current = target;
      place(point, reflection.delay);
    }
    bool moving = current != target;
    double contact = 0;
    for (unsigned i = 0; i < signal.frames; ++i) {
      if (moving) {
        const auto before = current.period;
        current.shift(target, model.slew);
        if (current.period != before) {
          place(point, reflection.delay);
        }
        moving = current != target;
      }

      const double x = close.reflect(a, i, current.near_gain, reflection.amount);
      const double y = distant.reflect(b, i, current.far_gain, reflection.amount);

      // the head can push a moving wire but cannot pull it back.
      const double free = current.attenuation * height + x + y;
      const double push = current.impact * std::max(0., signal.head[i] - current.gap - free);
      height = free + push;
      a.write(i, y + push);
      b.write(i, x + push);
      contact = std::max(contact, push);

      // only the reflected vibration radiates. a direct copy of the
      // impact would leak the original head into the wires-only tap.
      signal.add(index, i, x + y);
    }
    clear_tiny(close.last);
    clear_tiny(distant.last);
    clear_tiny(height);
    return contact;
  }
};

struct radiator {
  halfband_2x low;
  state_variable_memory memory;

  double output(const state_variable_stage& filter, double input) noexcept {
    const auto [band, bass] = filter.advance(input, memory);
    return input - std::numbers::sqrt2 * band - bass;
  }

  void settle() noexcept {
    low.clear_tiny_values();
    memory.clear_tiny();
  }
};

struct pickup {
  double all, solo;
};

struct side {
  std::array<wire, count> wires;
  halfband_2x input;
  double head{}, power{}, mix{-1};
  radiator all, solo;
  unsigned listening{};

  template <unsigned factor>
  void drive(
      vibration& waves, std::span<const float> audio, double amount, snare_meter& meter
  ) noexcept {
    const auto follow = [&](double x) {
      head += amount * (x - head);
      meter.head = std::max(meter.head, head);
      return head;
    };
    for (unsigned i = 0; i < audio.size(); ++i) {
      if constexpr (factor == 2) {
        const auto up = input.up(audio[i]);
        waves.head[2 * i] = follow(up[0]);
        waves.head[2 * i + 1] = follow(up[1]);
      } else {
        waves.head[i] = follow(audio[i]);
      }
    }
    clear_tiny(head);
    input.clear_tiny_values();
  }

  pickup hear(const vibration& waves, const setup& model, unsigned i) noexcept {
    const auto sound = all.output(model.radiation, waves.sum[i] * model.gain);
    const auto strand =
        listening >= 2 ? solo.output(model.radiation, waves.solo[i] * model.gain) : 0;

    // a sustained driver can excite several resonances at once. include the
    // energy of opposing waves and keep the same gain on an isolated wire.
    const double energy = waves.energy[i] * model.gain * model.gain;
    const double peak = sound * sound;
    power += model.slew * (energy + peak - power);
    const double load = 4 * power + peak + .35 * energy;
    const double gain = 1 / std::sqrt(std::sqrt(1 + load * load));
    return {sound * gain, strand * gain};
  }

  template <unsigned factor>
  void run(
      const effect_block& block,
      unsigned channel,
      tape storage,
      const setup& model,
      double blend,
      snare_meter& meter
  ) noexcept {
    const auto audio = block.samples(channel);
    const auto tap = block.probe.channel(channel, block.frames);
    const auto outlet = block.probe.outlet <= count + 1 ? block.probe.outlet : 0;
    if (outlet != listening) {
      solo = {};
      listening = outlet;
    }

    vibration waves;
    waves.frames = block.frames * factor;
    waves.outlet = outlet;
    drive<factor>(waves, audio, model.follow, meter);
    for (unsigned i = 0; i < count; ++i) {
      const auto push = wires[i].play(i, storage, model, waves);
      meter.contact[i] = std::max(meter.contact[i], push * model.gain);
    }

    if (mix < 0) {
      mix = blend;
    }
    for (unsigned i = 0; i < audio.size(); ++i) {
      auto [sound, strand] = hear(waves, model, factor * i);
      if constexpr (factor == 2) {
        const auto [next, second] = hear(waves, model, factor * i + 1);
        sound = all.low.down(sound, next);
        if (outlet >= 2) {
          strand = solo.low.down(strand, second);
        }
      }
      if (!tap.empty()) {
        tap[i] = float(outlet >= 2 ? strand : sound);
      }
      meter.wires = std::max(meter.wires, std::abs(sound));
      signal::smooth(mix, blend, model.slew * factor);
      audio[i] = float(audio[i] + mix * (sound - audio[i]));
    }
    clear_tiny(power);
    all.settle();
    solo.settle();
  }
};

} // namespace

wire_position::wire_position(const control_values& m, unsigned index) noexcept {
  const auto& strand = layout[index];
  hz = m.tune() * std::exp2(width * strand.detune * m.spread() * .01);
  gap_db = m.threshold() + strand.clearance;
}

struct snare_state::bed {
  std::array<side, 2> sides;
  std::unique_ptr<float[]> lines =
      std::make_unique_for_overwrite<float[]>(4 * count * capacity(maximum_rate));
  unsigned head{}, filled{}, separate{};
  snare_meter meter;
};

snare_state::snare_state() : state(std::make_unique<bed>()) {}

snare_state::~snare_state() = default;
snare_state::snare_state(snare_state&&) noexcept = default;
snare_state& snare_state::operator=(snare_state&&) noexcept = default;

void snare_state::reset() noexcept {
  state->sides = {};
  state->head = state->filled = state->separate = 0;
  state->meter = {};
  tail_ms = 0;
}

void snare_state::run(
    const control_values& m, double rate, const effect_block& audio
) noexcept {
  const auto factor = oversampling(rate);
  const auto clock = factor * rate;
  const auto length = capacity(clock);
  const unsigned frames = factor * audio.frames;
  const bool stereo = audio.audio.size() > 1;
  if (stereo && !state->separate) {
    state->sides[1] = state->sides[0];
  }
  const setup model(m, clock);
  tail_ms = m.decay();

  const auto blend = .01 * m.mix();
  for (unsigned c = 0; c < audio.audio.size(); ++c) {
    auto* data = state->lines.get() + c * length;
    const tape storage{
        data, length - 1, state->head, state->filled, c ? state->separate : length
    };
    auto& channel = state->sides[c];
    if (factor == 2) {
      channel.run<2>(audio, c, storage, model, blend, state->meter);
    } else {
      channel.run<1>(audio, c, storage, model, blend, state->meter);
    }
  }

  state->head = (state->head + frames) & (length - 1);
  state->filled = std::min(length, state->filled + frames);
  state->separate = stereo ? std::min(length, state->separate + frames) : 0;
  if (!audio.measure) {
    state->meter = {};
  }
}

snare_meter snare_state::take_meter() noexcept {
  return std::exchange(state->meter, {});
}

} // namespace knf::dsp
