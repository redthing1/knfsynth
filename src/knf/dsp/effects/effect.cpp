#include "knf/dsp/effects/effect.hpp"
#include "knf/dsp/effects/chorus.hpp"
#include "knf/dsp/effects/comb.hpp"
#include "knf/dsp/effects/compressor.hpp"
#include "knf/dsp/effects/convolver.hpp"
#include "knf/dsp/effects/delay.hpp"
#include "knf/dsp/effects/diffuser.hpp"
#include "knf/dsp/effects/divider.hpp"
#include "knf/dsp/effects/drive.hpp"
#include "knf/dsp/effects/eq.hpp"
#include "knf/dsp/effects/filter.hpp"
#include "knf/dsp/effects/imprint.hpp"
#include "knf/dsp/effects/lift.hpp"
#include "knf/dsp/effects/mesh.hpp"
#include "knf/dsp/effects/phaser.hpp"
#include "knf/dsp/effects/pitch_shift.hpp"
#include "knf/dsp/effects/resonator.hpp"
#include "knf/dsp/effects/room.hpp"
#include "knf/dsp/effects/shifter.hpp"
#include "knf/dsp/effects/snare.hpp"
#include "knf/dsp/effects/string.hpp"
#include "knf/dsp/effects/trails.hpp"
#include "knf/dsp/signal.hpp"

#include <utility>

namespace knf::dsp {

struct return_gain {
  return_peaks peaks;
  double weight{};
  bool started{};

  void combine(
      const control_values&, double rate, std::span<float>, std::span<const float>, bool measure
  ) noexcept;
};

template <class Input> struct return_path {
  std::array<return_gain, 2> gain;
  Input input;
};

void return_gain::combine(
    const control_values& settings,
    double rate,
    std::span<float> audio,
    std::span<const float> input,
    bool measure
) noexcept {
  const bool add = settings.kind() == module_kind::lane;
  const double amount = .01 * (add ? settings.level() : settings.mix());
  const double target = add && settings.invert() ? -amount : amount;
  // start a new note at its own level. a polarity flip slews through zero.
  if (!started) {
    weight = target;
    started = true;
  }
  std::size_t i = 0;
  if (weight != target) {
    const double step = signal::switch_step(rate);
    for (; i < audio.size() && weight != target; ++i) {
      weight = std::clamp(target, weight - step, weight + step);
      const double source = add ? input[i] : double(input[i]) - audio[i];
      if (add && measure) {
        const double level = std::abs(source);
        peaks.include(level, level * std::abs(weight));
      }
      audio[i] = float(audio[i] + weight * source);
    }
  }
  if (add) {
    if (measure) {
      // after the ramp, one peak describes both sides of the fader.
      float peak = 0;
      for (const auto sample : input.subspan(i)) {
        peak = std::max(peak, std::abs(sample));
      }
      peaks.include(peak, peak * std::abs(weight));
    } else {
      peaks = {};
    }
    if (weight != 0) {
      for (; i < audio.size(); ++i) {
        audio[i] = float(audio[i] + weight * input[i]);
      }
    }
  } else if (weight == 0) {
    return;
  } else if (weight == 1) {
    std::copy(input.begin() + i, input.end(), audio.begin() + i);
  } else {
    for (; i < audio.size(); ++i) {
      audio[i] = float(audio[i] + weight * (double(input[i]) - audio[i]));
    }
  }
}

effect::effect() = default;

effect::~effect() = default;

effect::effect(effect&&) noexcept = default;

effect& effect::operator=(effect&&) noexcept = default;

unsigned effect::size() const noexcept {
  return states.size();
}

void effect::reset(unsigned slot) noexcept {
  states.reset(slot);
}

void effect::freeze(module_kind kind, bool down) noexcept {
  for (unsigned i = 0; i < size(); ++i) {
    if (kind == module_kind::echo) {
      states.get<delay>(i).freeze(down);
    } else if (kind == module_kind::trails) {
      states.get<trails>(i).freeze(down);
    } else if (kind == module_kind::room) {
      states.get<room>(i).freeze(down);
    }
  }
}

std::optional<std::array<unsigned, 2>> effect::held_loop(
    unsigned slot, module_kind kind
) const noexcept {
  if (kind == module_kind::echo) {
    const auto& line = states.get<delay>(slot);
    if (line.frozen()) {
      return line.loop_frames();
    }
  } else if (kind == module_kind::trails) {
    const auto& line = states.get<trails>(slot);
    if (line.frozen()) {
      return std::array<unsigned, 2>{line.loop_frames(), line.loop_frames()};
    }
  } else if (kind == module_kind::room && states.get<room>(slot).frozen()) {
    return std::array<unsigned, 2>{};
  }
  return std::nullopt;
}

void effect::inherit(unsigned slot, effect& prior) noexcept {
  states.inherit(slot, prior.states);
  states.visit(
      slot,
      [](filter_slot& stage) {
        if (auto* svf = std::get_if<svf_state>(&stage.current.circuit)) {
          svf->conversion.inherit();
        }
      },
      [](auto&) {}
  );
}

void effect::prepare(module_kind kind, unsigned count) {
  if (is_filter(kind)) {
    states.prepare<filter_slot>(count);
  } else if (kind == module_kind::chorus) {
    states.prepare<chorus>(count);
  } else if (kind == module_kind::diffuser) {
    states.prepare<diffuser>(count);
  } else if (kind == module_kind::convolve) {
    states.prepare<convolver>(count);
  } else if (kind == module_kind::compressor) {
    states.prepare<compressor>(count);
  } else if (kind == module_kind::imprint) {
    states.prepare<imprint>(count);
  } else if (kind == module_kind::lift) {
    states.prepare<lift>(count);
  } else if (kind == module_kind::eq) {
    states.prepare<pair<equalizer>>(count);
  } else if (kind == module_kind::phaser) {
    states.prepare<pair<phaser>>(count);
  } else if (kind == module_kind::echo) {
    states.prepare<delay>(count);
  } else if (kind == module_kind::trails) {
    states.prepare<trails>(count);
  } else if (kind == module_kind::room) {
    states.prepare<room>(count);
  } else if (kind == module_kind::shifter) {
    states.prepare<shifter>(count);
  } else if (kind == module_kind::transpose) {
    states.prepare<pitch_shift>(count);
  } else if (kind == module_kind::snare) {
    states.prepare<snare_state>(count);
  } else if (kind == module_kind::string) {
    states.prepare<string_state>(count);
  } else if (kind == module_kind::comb) {
    states.prepare<comb_state>(count);
  } else if (kind == module_kind::mesh) {
    states.prepare<mesh_state>(count);
  } else if (kind == module_kind::body) {
    states.prepare<pair<resonator_state>>(count);
  } else if (kind == module_kind::parallel) {
    states.prepare<return_path<divider>>(count);
  } else if (kind == module_kind::groups || kind == module_kind::lane) {
    states.prepare<return_path<branch_route>>(count);
  } else {
    states.prepare<pair<drive_state>>(count);
  }
}

void effect::widen(unsigned slot) noexcept {
  states.visit(
      slot,
      []<typename T>(pair<T>& sides) { sides[1] = sides[0]; },
      []<class Input>(return_path<Input>& path) {
        path.gain[1] = path.gain[0];
        if constexpr (std::is_same_v<Input, divider>) {
          path.input.widen();
        }
      },
      [](filter_slot& filter) {
        filter.current.widen();
        if (filter.fading) {
          filter.fading->old.widen();
        }
      },
      [](auto&) {}
  );
}

void effect::follow_filter(unsigned slot, const effect& prior) noexcept {
  auto& next = states.get<filter_slot>(slot).current;
  const auto& old = prior.states.get<filter_slot>(slot).current;

  // a split keeps the tail in the original path. both branches must
  // keep following the same controls, even partway through a ramp.
  next.tuning = old.tuning;
  if (const auto* svf = std::get_if<svf_state>(&old.circuit)) {
    auto& stage = next.circuit.emplace<svf_state>(*svf);
    stage.sides = {};
  }
}

void effect::change_filter(unsigned slot, const effect& prior, module_view previous) noexcept {
  auto& next = states.get<filter_slot>(slot);
  const auto& old = prior.states.get<filter_slot>(slot);
  next.current = {};
  next.fading = filter_change{old.current, previous.values};
}

void effect::process(
    unsigned slot, module_view model, double key, double rate, const effect_block& block
) noexcept {
  const auto& m = model.values;
  const auto detect = [&](auto& effect) {
    effect.run(
        m,
        rate,
        block.stereo(),
        block.sidechain,
        block.probe.outlet == stereo_block::detector_outlet,
        block.sidechain_offset
    );
  };
  const auto each = [&](auto& sides, auto run) {
    for (unsigned ch = 0; ch < block.audio.size(); ++ch) {
      run(sides[ch], block.samples(ch));
    }
  };

  states.visit(
      slot,
      [&](filter_slot& filter) {
        const auto right = block.audio.size() > 1 ? block.samples(1) : std::span<float>{};
        wet_meter levels;
        const filter_audio audio{
            block.samples(0), right, block.sweeps, block.measure ? &levels : nullptr
        };
        filter.process(model, key, rate, audio, block.before_amp, block.driver);
        if (block.measure) {
          // undo this block's trim, preserving resonance and bass compensation.
          filter.levels.include(levels, signal::gain(m.trim()));
        } else {
          filter.levels = {};
        }
      },
      [&](pair<resonator_state>& sides) {
        const auto& probe = block.probe;
        for (unsigned ch = 0; ch < block.audio.size(); ++ch) {
          sides[ch].run(
              model, key, rate, block.samples(ch), probe.outlet, probe.channel(ch, block.frames)
          );
        }
      },
      [&](comb_state& comb) { comb.run(m, key, rate, block); },
      [&](mesh_state& mesh) { mesh.run(m, key, rate, block); },
      [&](snare_state& wires) { wires.run(m, rate, block); },
      [&](string_state& string) {
        const auto right = block.audio.size() > 1 ? block.samples(1) : std::span<float>{};
        string.run(m, key, rate, block.samples(0), right);
      },
      [&](pair<phaser>& sides) {
        const phaser_bank bank(m, rate);
        for (unsigned ch = 0; ch < block.audio.size(); ++ch) {
          sides[ch].run(bank, block.samples(ch), block.probe.channel(ch, block.frames));
        }
      },
      [&](pair<equalizer>& sides) {
        const auto& probe = block.probe;
        for (unsigned ch = 0; ch < block.audio.size(); ++ch) {
          sides[ch].run(
              m, rate, block.samples(ch), probe.outlet, probe.channel(ch, block.frames)
          );
        }
      },
      [&](pair<drive_state>& sides) {
        each(sides, [&](auto& shaper, auto audio) {
          shaper.run(m, rate, audio, block.measure);
        });
      },
      [&]<class Input>(return_path<Input>& path) {
        for (unsigned ch = 0; ch < block.audio.size(); ++ch) {
          std::span<const float> source{block.source[ch]->data(), block.frames};
          path.gain[ch].combine(m, rate, block.samples(ch), source, block.measure);
        }
      },
      [&](compressor& comp) { detect(comp); },
      [&](convolver& ir) { ir.run(model, rate, block.stereo()); },
      [&](imprint& shape) { detect(shape); },
      [&](lift& bands) { bands.run(m, rate, block.stereo(), block.probe.outlet); },
      [&](trails& line) {
        line.run(m, rate, block.bpm, block.stereo(), block.feedback, block.probe.outlet);
      },
      [&](delay& line) {
        line.run(m, rate, block.bpm, block.stereo(), block.feedback, block.probe.outlet);
      },
      [&](room& space) {
        space.run(m, rate, block.stereo(), block.feedback, block.probe.outlet);
      },
      [&](chorus& line) { line.run(m, rate, block.stereo(), block.bpm); },
      [&](auto& stereo) { stereo.run(m, rate, block.stereo()); }
  );
}

input_range effect::take_drive(unsigned slot) noexcept {
  input_range input;
  for (auto& shaper : states.get<pair<drive_state>>(slot)) {
    input.include(std::exchange(shaper.range, {}));
  }
  return input;
}

compression_meter effect::take_compression(unsigned slot) noexcept {
  return states.get<compressor>(slot).take_meter();
}

lift_meter effect::take_lift(unsigned slot) noexcept {
  return states.get<lift>(slot).take_meter();
}

const imprint_meter& effect::tone(unsigned slot) const noexcept {
  return states.get<imprint>(slot).meter;
}

trail_meter effect::take_trails(unsigned slot) noexcept {
  return states.get<trails>(slot).take_meter();
}

snare_meter effect::take_snare(unsigned slot) noexcept {
  return states.get<snare_state>(slot).take_meter();
}

tap_meter effect::take_taps(unsigned slot) noexcept {
  return states.get<delay>(slot).take_meter();
}

double effect::control_output(unsigned slot) const noexcept {
  return states.get<compressor>(slot).reduction();
}

divider& effect::split(unsigned slot) noexcept {
  return states.get<return_path<divider>>(slot).input;
}

branch_route& effect::branch(unsigned slot) noexcept {
  return states.get<return_path<branch_route>>(slot).input;
}

return_peaks effect::take_return(unsigned slot) noexcept {
  return_peaks mix;
  for (auto& gain : states.get<return_path<branch_route>>(slot).gain) {
    const auto peaks = std::exchange(gain.peaks, {});
    mix.include(peaks.input, peaks.output);
  }
  return mix;
}

filter_meter effect::take_filter(unsigned slot) noexcept {
  filter_meter meter{};
  states.visit(
      slot,
      [&](filter_slot& filter) {
        meter.peaks = std::exchange(filter.current.peaks, {});
        meter.levels = std::exchange(filter.levels, {});
      },
      [&](auto& model) {
        if constexpr (requires { model.take_drive(); }) {
          meter.peaks.input = model.take_drive();
        }
      }
  );
  return meter;
}

modal_energy effect::ringing(unsigned slot) const noexcept {
  modal_energy energy;
  for (const auto& channel : states.get<pair<resonator_state>>(slot)) {
    channel.measure(energy);
  }
  return energy;
}

double effect::chorus_phase(unsigned slot) const noexcept {
  return states.get<chorus>(slot).position();
}

double effect::ringing_decay(unsigned slot, module_kind kind) const noexcept {
  if (kind == module_kind::snare) {
    return states.get<snare_state>(slot).tail_ms;
  }
  if (kind == module_kind::string) {
    return states.get<string_state>(slot).tail_ms;
  }
  if (kind == module_kind::comb) {
    return states.get<comb_state>(slot).tail_ms;
  }
  if (kind == module_kind::mesh) {
    return states.get<mesh_state>(slot).tail_ms;
  }
  return states.get<pair<resonator_state>>(slot)[0].tail_ms;
}

} // namespace knf::dsp
