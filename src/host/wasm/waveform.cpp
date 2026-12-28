#include "host/wasm/waveform.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/player/wiring.hpp"

#include <algorithm>

namespace knf::host::plots {
namespace {

struct channel {
  dsp::oscillator_state oscillator;
  dsp::harmonic_state harmonics;
  dsp::source_input modulation;
};

} // namespace

bool waveform::input(
    unsigned index, unsigned target, control_values values, const harmonic_frames& drawing
) {
  if (!index) {
    sources.clear();
  }
  if (index != sources.size() || index + 1 >= limits::chain || !is_oscillator(values.kind())) {
    return false;
  }

  // zero is the carrier on the wire. reserve id zero for an unconnected output.
  auto& node = sources.emplace_back(module_spec(values.kind(), index + 2), target + 1);
  node.module.base = values;
  if (values.kind() == module_kind::wave) {
    return node.module.set_drawing(stroke::shared, make_drawing(drawing));
  }
  return true;
}

const float* waveform::render(
    control_values carrier, unsigned count, double rate, double hz, double duration
) {
  if (!count) {
    sources.clear();
  }
  const auto kind = carrier.kind();
  if (sources.size() != count || count >= limits::chain || rate <= 0) {
    return nullptr;
  }
  if (kind != module_kind::osc && kind != module_kind::pulse &&
      (count || kind != module_kind::noise)) {
    return nullptr;
  }
  auto& output = sources.emplace_back(module_spec(kind, 1));
  output.module.base = carrier;
  const auto order = player::wire_sources(sources);
  if (order.empty() || order.back().node != &output) {
    return nullptr;
  }

  // connected oscillators share a key and time window. a lone shape
  // editor normalizes pitch so warp and the sub cycle stay visible.
  if (hz <= 0 && kind != module_kind::noise) {
    const double periods = kind == module_kind::osc ? 2. : 1.;
    hz = periods * rate / (samples.size() - 1);
    output.module.base[param::pitch] = output.module.base[param::cents] = 0;
    if (kind == module_kind::osc) {
      output.module.base[param::ratio] = 1;
    }
  }

  std::vector<channel> channels(order.size());
  dsp::noise_source noise;
  dsp::source_output buffer;
  for (unsigned start = 0; start < samples.size(); start += dsp::quantum) {
    const auto frames = std::min(dsp::quantum, unsigned(samples.size()) - start);
    const double age = start * 1000. / rate;
    const dsp::render_slice slice{rate, hz, age, frames, 0, dsp::quantum - frames, duration};
    for (unsigned i = 0; i < order.size(); ++i) {
      if (order[i].receives) {
        channels[i].modulation.clear(frames);
      }
    }
    for (unsigned i = 0; i < order.size(); ++i) {
      const auto& [node, feeds, receives] = order[i];
      const auto& m = node->module.base;
      auto& state = channels[i];
      if (m.kind() == module_kind::noise) {
        noise.render(m, slice, buffer.audio);
      } else {
        auto* spectrum = m.kind() == module_kind::wave ? &state.harmonics : nullptr;
        const auto* input = receives ? &state.modulation : nullptr;
        state.oscillator.render({m, node->module.drawing}, spectrum, slice, input, buffer);
      }
      if (feeds >= 0) {
        channels[feeds].modulation.add(buffer, m, slice);
      }
    }
    std::copy_n(buffer.audio.begin(), frames, samples.begin() + start);
  }
  return samples.data();
}

} // namespace knf::host::plots
