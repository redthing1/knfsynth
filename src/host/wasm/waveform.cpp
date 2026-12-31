#include "host/wasm/waveform.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/player/inserts.hpp"
#include "knf/player/wiring.hpp"

#include <algorithm>

namespace knf::host::plots {
namespace {

struct channel {
  dsp::source_voices voices;
  dsp::sync_clock clock;
  dsp::source_input modulation;
  std::vector<player::insert> mod_fx;
  std::vector<dsp::wire_motion> motion;
};

} // namespace

bool waveform::input(unsigned index, node_id follows, node_id trigger, module_spec source) {
  if (!index) {
    effect_count = 0;
    excerpt = 0;
    sources.clear();
    wires.clear();
  }
  if (index != sources.size() || index + 1 >= limits::chain ||
      (!is_oscillator(source.kind()) && !is_audio_driver(source.kind())) ||
      !valid_drawing(source.kind(), source.drawing)) {
    return false;
  }

  // id 1 is the carrier, zero is a pitch reference with no sound in the trace.
  source.id = index + 2;
  source.trigger_from = trigger;
  sources.emplace_back(std::move(source), 0, follows);
  return true;
}

unsigned* waveform::hit_numbers() {
  if (sources.empty() || sources.back().module.kind() != module_kind::contact) {
    return nullptr;
  }
  excerpt = sources.back().module.id;
  numbers.fill(0);
  return numbers.data();
}

bool waveform::effect(module_spec processor) {
  if (sources.empty() || effect_count == limits::chain || !is_mod_effect(processor.kind())) {
    return false;
  }
  processor.id = limits::chain + limits::routes + effect_count + 1;
  if (!processor.valid()) {
    return false;
  }
  ++effect_count;
  sources.back().mod_fx.emplace_back(std::move(processor));
  return true;
}

bool waveform::connect(node_id from, node_id to, int stop, control_values values) {
  if (wires.size() >= limits::routes || !to || from < 2 || from > sources.size() + 1) {
    return false;
  }

  const auto& chain = sources[from - 2].mod_fx;
  if (stop < -1 || stop > int(chain.size())) {
    return false;
  }

  auto& wire = wires.emplace_back();
  if (stop >= 0) {
    wire.mod_tap = stop ? chain[stop - 1].module.id : 0;
  }
  wire.settings.id = limits::chain + node_id(wires.size());
  wire.from = from;
  wire.audio_only = is_audio_driver(sources[from - 2].module.kind());
  wire.to = to;
  wire.settings.base = values;
  return wire.settings.valid();
}

const float* waveform::render(
    module_spec carrier,
    node_id follows,
    unsigned count,
    double rate,
    double hz,
    double duration,
    double bpm,
    unsigned length,
    wave_view view,
    node_id clock
) {
  if (!count) {
    sources.clear();
    wires.clear();
  }
  const auto kind = carrier.kind();
  if (sources.size() != count || count >= limits::chain || rate <= 0) {
    return nullptr;
  }
  if ((!is_oscillator(kind) && (count || kind != module_kind::noise)) ||
      !valid_drawing(kind, carrier.drawing)) {
    return nullptr;
  }
  // Keep the shape editable while the carrier is muted. Upstream mutes
  // still determine which inputs can change the shape.
  if (view != wave_view::stereo) {
    carrier.base[param::on] = 1;
  }
  carrier.id = 1;
  auto& output = sources.emplace_back(std::move(carrier));
  output.follows = follows;
  const auto plan = player::wire_sources(sources, wires);
  const auto& order = plan.audio;
  if (order.empty()) {
    return nullptr;
  }

  if (length < 2 || length > buffer.size()) {
    return nullptr;
  }

  // connected oscillators share a key and time window. a lone shape
  // editor normalizes pitch so warp and the sub cycle stay visible.
  if (hz <= 0 && kind != module_kind::noise) {
    const auto& controls = output.module.base;
    const double periods = kind == module_kind::osc ? controls.sub_turns() : 1.;
    hz = periods * rate / (length - 1);
    output.module.base[param::pitch] = output.module.base[param::cents] = 0;
    output.module.base[param::ratio] = 1;
    output.module.base[param::offset_hz] = 0;
  }

  std::array<player::source_parameters, limits::chain> settings;
  for (unsigned i = 0; i < order.size(); ++i) {
    const auto& model = order[i].node->module;
    settings[i].model.emplace(model.base, model.drawing);
    settings[i].reference = hz;
  }
  player::tune_sources(plan.pitch, settings);
  frequency = 0;
  if (is_oscillator(kind)) {
    const auto source = std::ranges::find(order, &output, &player::wired_source::node);
    const auto& target = settings[source - order.begin()];
    frequency = dsp::tuned_hz(target.model->values, target.reference);
  }

  // show two turns of the selected clock. pitch references may differ
  // from the key, and an fm input can move individual crossings.
  clock_hz = 0;
  if (clock) {
    const auto it =
        std::ranges::find(order, clock, [](const auto& item) { return item.node->module.id; });
    if (it == order.end() || clock == 1 || !is_oscillator(it->node->module.kind()) ||
        view == wave_view::capture) {
      return nullptr;
    }
    const auto& timing = settings[it - order.begin()];
    clock_hz = dsp::tuned_hz(timing.model->values, timing.reference);
    for (const auto& link : it->outputs) {
      if (link.to && order[*link.to].node == &output) {
        clock_hz /= unsigned(link.settings->base.every() + .5);
        break;
      }
    }
  }
  const bool show_clock = clock && view == wave_view::trace;
  if (show_clock) {
    span = std::clamp(2. * rate / clock_hz, 1., double(buffer.size() - 1));
    length = unsigned(std::ceil(span)) + 1;
    std::fill_n(crossings.begin(), length, 0.f);
    std::fill_n(window.begin(), length, 1.f);
  }

  const auto& tone = output.module.base;
  const double width = tone.has(param::peak_width) ? tone.peak_width() : 0.;
  auto samples = std::span(buffer).first(length);
  std::span<float> right;
  if (view == wave_view::stereo) {
    captured.resize(2 * length);
    samples = std::span(captured).first(length);
    right = std::span(captured).last(length);
  } else if (view == wave_view::spectrum) {
    const double base = clock ? std::min(frequency, clock_hz) : frequency;
    samples = peaks.prepare(rate, base, width);
  } else if (view == wave_view::capture) {
    if (!(frequency > 0 && hz > 0)) {
      return nullptr;
    }
    // allow several turns at either pitch, including a guard on both sides.
    const double period = rate / (wires.empty() ? frequency : std::min(hz, frequency));
    captured.resize(unsigned(std::clamp(std::ceil(24 * period), 128., 65536.)));
    samples = captured;
  }

  std::vector<channel> channels(order.size());
  for (unsigned i = 0; i < order.size(); ++i) {
    channels[i].voices.prepare(order[i].node->module.kind(), 1);
    channels[i].motion.resize(order[i].outputs.size());
    auto& chain = channels[i].mod_fx;
    const auto& stops = order[i].stops;
    const auto count = stops.empty() ? 0 : stops.back().after;
    chain.reserve(count);
    for (const auto& stage : std::span(order[i].node->mod_fx).first(count)) {
      auto& effect = chain.emplace_back(stage.module, 1);
      effect.prepare(1);
    }
  }

  player::insert_renderer<1> mono;
  const double key = hz > 0 ? 69 + 12 * std::log2(hz / 440) : 60;
  dsp::source_output block;
  dsp::oscillator_audition layer{};
  if (view == wave_view::divided) {
    layer.outlet = source_taps::divided;
  } else if (view == wave_view::pulse) {
    layer.outlet = source_taps::pulse;
  }
  for (unsigned start = 0; start < samples.size(); start += dsp::quantum) {
    const auto frames = std::min(dsp::quantum, unsigned(samples.size()) - start);
    const double age = start * 1000. / rate;
    dsp::render_slice slice{
        rate, hz, age, frames, 0, dsp::quantum - frames, duration, bpm, start
    };
    for (unsigned i = 0; i < order.size(); ++i) {
      if (order[i].ports.audio) {
        channels[i].modulation.clear(frames);
      }
    }
    for (unsigned i = 0; i < order.size(); ++i) {
      const auto& [node, outputs, ports, stops] = order[i];
      if (node != &output && outputs.empty() && !ports.emits) {
        continue;
      }
      const auto& m = node->module.base;
      slice.hz = settings[i].reference;
      auto& state = channels[i];
      block.clock = outputs.empty() ? nullptr : &state.clock;
      block.audition = layer.outlet && node == &output ? &layer : nullptr;
      const auto* input = ports.bind(i, state.modulation, block, triggers);
      state.voices.render(0, *settings[i].model, slice, input, block);
      // compare voices at the same point as the instrument's source mixer.
      if (node == &output && !right.empty()) {
        dsp::source_mix a{}, b{};
        state.voices.mix(0, *settings[i].model, slice, block, {a, &b});
        std::copy_n(a.dry.begin(), frames, samples.begin() + start);
        std::copy_n(b.dry.begin(), frames, right.begin() + start);
      }
      if (block.events && node->module.id == excerpt) {
        block.events->number_by_row(numbers);
      }
      if (stops.empty() || !m.on()) {
        continue;
      }
      player::insert_renderer<1>::block io{{&block.audio}, {}, 0, frames, rate, key};
      io.before_amp = true;
      const auto read = [](const player::target& control) {
        const auto& spec = control.spec();
        return module_view{spec.base, spec.drawing};
      };
      const auto send = [&](const player::modulation_stop& stop) {
        for (const auto index : stop.wires) {
          const auto& wire = outputs[index];
          auto& input = channels[*wire.to].modulation;
          const auto previous = input.window_count;
          std::span<float> marks;
          if (show_clock && node->module.id == clock && order[*wire.to].node == &output) {
            marks = std::span(crossings).subspan(start, frames);
          }
          input.add(block, m, wire.settings->base, slice, state.motion[index], marks);
          if (!marks.empty() && input.window_count > previous) {
            const auto& taper = input.windows[previous];
            for (unsigned j = 0; j < frames; ++j) {
              window[start + j] = float(taper.gain(j, 0, taper.amount(j)));
            }
          }
        }
      };
      mono.modulate(state.mod_fx, stops, io, {.measure = false}, read, send);
    }
    if (right.empty()) {
      const auto& audio =
          block.monitor == dsp::source_tap::preview ? block.preview : block.audio;
      std::copy_n(audio.begin(), frames, samples.begin() + start);
    }
  }
  return view == wave_view::spectrum ? peaks.measure(rate) : samples.data();
}

} // namespace knf::host::plots
