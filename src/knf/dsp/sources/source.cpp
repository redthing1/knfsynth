#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/signal.hpp"

namespace knf::dsp {

void source_input::clear(unsigned n) noexcept {
  std::fill_n(phase.begin(), n, 0);
  std::fill_n(frequency.begin(), n, 0);
  std::fill_n(sync.begin(), n, 0);
  std::fill_n(ring.begin(), n, 1);
}

void source_input::add(
    const source_output& source, const control_values& m, const render_slice& slice
) noexcept {
  const double depth = m.depth * .01;
  if (!m.on || !depth) {
    return;
  }

  switch (int(m.link)) {
  case 0:
    for (unsigned i = 0; i < slice.frames; ++i) {
      phase[i] += source.audio[i] * depth * .89;
    }
    break;
  case 1: {
    const double cycles = depth * 1650 / slice.rate;
    for (unsigned i = 0; i < slice.frames; ++i) {
      frequency[i] += source.audio[i] * cycles;
    }
    break;
  }
  case 2:
    for (unsigned i = 0; i < slice.frames; ++i) {
      sync[i] += source.wrap[i] * depth;
    }
    break;
  case 3:
    for (unsigned i = 0; i < slice.frames; ++i) {
      ring[i] *= 1 + depth * (source.audio[i] - 1.);
    }
    break;
  }
}

void source_state::reset(module_kind kind) noexcept {
  oscillator = {};
  level = cursor = -1;

  switch (kind) {
  case module_kind::wave:
    state.emplace<harmonic_state>();
    break;
  case module_kind::noise:
    state.emplace<noise_source>();
    break;
  case module_kind::field:
    state.emplace<field_source>();
    break;
  case module_kind::bank:
    state.emplace<partial_source>();
    break;
  case module_kind::take:
    state.emplace<sample_source>();
    break;
  default:
    state.emplace<std::monostate>();
    break;
  }
}

void source_state::render(
    module_view model, const render_slice& slice, const source_input* input, source_output& out
) noexcept {
  const auto& [kind, m, shape] = model;
  if (!m.on) {
    std::fill_n(out.audio.begin(), slice.frames, 0);
    std::fill_n(out.wrap.begin(), slice.frames, 0);
    return;
  }

  switch (kind) {
  case module_kind::noise:
    std::get<noise_source>(state).render(m, slice, out.audio);
    break;
  case module_kind::field:
    cursor =
        std::get<field_source>(state).render(m, std::get<noise_field>(shape), slice, out.audio);
    break;
  case module_kind::bank:
    cursor =
        std::get<partial_source>(state).render(m, std::get<partial_bank>(shape), slice, out);
    break;
  case module_kind::take:
    cursor = std::get<sample_source>(state).render(
        m, *std::get<recording_ptr>(shape), slice, out.audio
    );
    break;
  default:
    oscillator.render(model, std::get_if<harmonic_state>(&state), slice, input, out);
    break;
  }
}

void source_state::mix(
    module_view model,
    const render_slice& slice,
    const source_output& out,
    sample_block& dry,
    sample_block& send
) noexcept {
  const auto& m = model.values;
  if (!m.on) {
    return;
  }

  const double gain = m.level * .01;
  const double start = level < 0 ? gain : level;
  const double step = (gain - start) / (slice.frames + slice.remaining);
  level = slice.remaining ? start + step * slice.frames : gain;

  for (unsigned i = 0; i < slice.frames; ++i) {
    dry[i] += out.audio[i] * (start + i * step);
  }

  if (model.kind == module_kind::wave && m.high > 0) {
    for (unsigned i = 0; i < slice.frames; ++i) {
      send[i] += out.upper[i] * gain * m.high * .01;
    }
  }
}
} // namespace knf::dsp
