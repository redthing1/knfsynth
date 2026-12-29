#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/signal.hpp"

namespace knf::dsp {

void source_input::clear(unsigned n) noexcept {
  std::fill_n(phase.begin(), n, 0);
  std::fill_n(frequency.begin(), n, 0);
  std::fill_n(ring.begin(), n, 1);

  synced = false;
  std::fill_n(sync.begin(), n, 0);
  std::fill_n(remaining.begin(), n, 0);
}

void source_input::add(
    const source_output& source, const control_values& m, const render_slice& slice
) noexcept {
  const double depth = m.depth() * .01;
  if (!m.on() || !depth) {
    return;
  }

  using oscillator_input::mode;
  const auto link = mode(unsigned(m.link()));
  switch (link) {
  case mode::phase:
    for (unsigned i = 0; i < slice.frames; ++i) {
      phase[i] += source.audio[i] * depth * oscillator_input::phase_range;
    }
    break;
  case mode::frequency:
  case mode::indexed: {
    // the index follows the driver's tuned centre, even when its audio
    // contains several detuned members or is itself modulated.
    const double cycles =
        link == mode::indexed
            ? depth * oscillator_input::indexed_range * oscillator_rates(m, slice).step
            : depth * oscillator_input::frequency_range / slice.rate;
    for (unsigned i = 0; i < slice.frames; ++i) {
      frequency[i] += source.audio[i] * cycles;
    }
    break;
  }
  case mode::sync:
    synced = true;
    for (unsigned i = 0; i < slice.frames; ++i) {
      if (const double at = source.wrap[i]) {
        // clock inputs in the same sample add their depths and share
        // a crossing at their depth-weighted position.
        const double total = sync[i] + depth;
        remaining[i] += (1. - at - remaining[i]) * depth / total;
        sync[i] = float(total);
      }
    }
    break;
  case mode::ring:
    for (unsigned i = 0; i < slice.frames; ++i) {
      ring[i] *= 1 + depth * (source.audio[i] - 1.);
    }
    break;
  }
}

void source_voices::prepare(module_kind kind, table_workspace* workspace) {
  edits.reset();
  pulses.reset();
  switch (kind) {
  case module_kind::table:
    engines.prepare<oscillator_bank>(limits::voices);
    edits = std::make_unique<table_edit>();
    edits->workspace = workspace;
    break;
  case module_kind::pulse:
    engines.prepare<oscillator_bank>(limits::voices);
    pulses = std::make_unique<pulse_spectrum>();
    break;
  case module_kind::wave:
    engines.prepare<harmonic_voice>(limits::voices);
    break;
  case module_kind::noise:
    engines.prepare<noise_source>(limits::voices);
    break;
  case module_kind::contact:
    engines.prepare<contact_source>(limits::voices);
    break;
  case module_kind::field:
    engines.prepare<field_source>(limits::voices);
    break;
  case module_kind::bank:
    engines.prepare<partial_source>(limits::voices);
    break;
  case module_kind::take:
    engines.prepare<sample_source>(limits::voices);
    break;
  default:
    engines.prepare<oscillator_bank>(limits::voices);
    break;
  }
}

void source_voices::replace_drawing(
    const module_spec& model, stroke scope, drawing_data& retired
) noexcept {
  if (edits) {
    edits->replace(model, scope, retired);
  }
}

void source_voices::reset(unsigned slot, phase_mode mode, unsigned seed) noexcept {
  if (edits) {
    edits->notes[slot] = {};
  }
  engines.reset(slot, mode, seed);
  outputs[slot] = {};
}

void source_voices::inherit(unsigned slot, const source_voices& previous) noexcept {
  engines.inherit(slot, previous.engines);
  outputs[slot] = previous.outputs[slot];
  if (edits) {
    const auto& earlier = previous.edits->notes[slot];
    edits->notes[slot] = {.playing = earlier.playing, .heads = earlier.heads};
  }
}

// a split starts in phase with its parent, with independent controls and gain.
void source_voices::split(
    unsigned slot, const source_voices& previous, module_kind kind
) noexcept {
  reset(slot);
  if (kind == module_kind::wave) {
    engines.get<harmonic_voice>(slot).oscillator =
        previous.engines.get<harmonic_voice>(slot).oscillator;
  } else if (kind == module_kind::bank || is_oscillator(kind)) {
    engines.inherit(slot, previous.engines);
    if (edits) {
      const auto& earlier = previous.edits->notes[slot];
      edits->notes[slot] = {.heads = earlier.heads};
    }
  }
}

void source_voices::render(
    unsigned slot,
    module_view model,
    const render_slice& slice,
    const source_input* input,
    source_output& out,
    stroke scope,
    unsigned outlet,
    bool split
) noexcept {
  out.stereo = false;
  out.monitor_detail = false;
  out.monitor_preview = false;
  const auto& m = model.values;
  if (!m.on()) {
    std::fill_n(out.audio.begin(), slice.frames, 0);
    std::fill_n(out.wrap.begin(), slice.frames, 0);
    return;
  }

  const auto& shape = model.drawing;
  auto& cursor = outputs[slot].cursor;
  engines.visit(
      slot,
      [&](oscillator_bank& bank) {
        if (edits) {
          out.monitor_detail = outlet == selected_group;
          out.monitor_preview = outlet && !out.monitor_detail;
          edits->render(slot, scope, outlet, split, bank, model, slice, input, out);
        } else {
          bank.render(model, slice, input, out, {.pulses = pulses.get()});
        }
        cursor = m.wander() ? bank.wander_cursor() : -1;
      },
      [&](harmonic_voice& wave) {
        out.monitor_detail = outlet != 0;
        wave.oscillator.render(model, slice, input, out, {.harmonics = &wave.harmonics});
        cursor = m.wander() ? wave.oscillator.wander_cursor() : -1;
      },
      [&](noise_source& noise) { noise.render(m, slice, out.audio); },
      [&](field_source& field) {
        cursor = field.render(m, drawing_as<noise_field>(shape), slice, out.audio);
      },
      [&](contact_source& hand) {
        cursor = hand.render(m, drawing_as<contact_pattern>(shape), slice, out, outlet);
      },
      [&](partial_source& bank) {
        cursor = bank.render(m, drawing_as<partial_bank>(shape), slice, out, outlet);
      },
      [&](sample_source& sample) {
        cursor = sample.render(m, drawing_as<recording>(shape), slice, out.audio);
      }
  );
}

void source_mix::clear(unsigned frames) noexcept {
  std::fill_n(dry.begin(), frames, 0);
}

void source_mix::duplicate(const source_mix& other, unsigned frames, bool tapped) noexcept {
  std::copy_n(other.dry.begin(), frames, dry.begin());
  if (tapped) {
    std::copy_n(other.tap.begin(), frames, tap.begin());
  }
}

void source_mix::listen(const source_output& out, unsigned frames, int side) noexcept {
  const auto& centre = out.monitor_detail ? out.detail : out.audio;
  const auto& signal = out.monitor_preview ? out.preview : centre;
  if (!out.stereo) {
    std::copy_n(signal.begin(), frames, tap.begin());
    return;
  }
  const auto& width = out.monitor_detail ? out.detail_side : out.side;
  const auto& difference = out.monitor_preview ? out.preview_side : width;
  for (unsigned i = 0; i < frames; ++i) {
    tap[i] = signal[i] + side * difference[i];
  }
}

void source_voices::mix(
    unsigned slot,
    module_view model,
    const render_slice& slice,
    const source_output& out,
    source_destinations destinations
) noexcept {
  auto [left, right, lane, band, copies, buffers] = destinations;
  const auto& m = model.values;
  if (!m.on()) {
    return;
  }

  auto& state = outputs[slot];
  const double gain = m.level() * .01;
  const bool fresh = state.level < 0;
  const auto follow = [&](double& current, double target) {
    if (fresh) {
      current = target;
    }
    return slice.ramp_to(current, target);
  };
  const auto volume = follow(state.level, gain);

  const auto position = signal::panorama::source(m.pan());
  const auto left_gain = follow(state.left, position.left);
  const auto right_gain = follow(state.right, position.right);
  const auto spread = follow(state.width, position.width);

  auto add = [&](const sample_block& centre,
                 const sample_block& side,
                 sample_block& a,
                 sample_block* b,
                 ramp scale) {
    if (!b) {
      for (unsigned i = 0; i < slice.frames; ++i) {
        a[i] += centre[i] * scale(i);
      }
      return;
    }

    for (unsigned i = 0; i < slice.frames; ++i) {
      const double weight = scale(i);
      const double offset = out.stereo ? side[i] * spread(i) : 0;
      a[i] += (centre[i] + offset) * weight * left_gain(i);
      (*b)[i] += (centre[i] - offset) * weight * right_gain(i);
    }
  };
  auto& first = lane ? lane->left : left.dry;
  auto* second = right ? (lane ? &lane->right : &right->dry) : nullptr;
  if (!band) {
    add(out.audio, out.side, first, second, volume);
  } else {
    // each component has already played once. take the selected contribution
    // away before mixing other sources, leaving the modulation signal intact.
    for (unsigned i = 0; i < slice.frames; ++i) {
      const double g = volume(i);
      const double selected = out.detail[i], rest = double(out.audio[i]) - selected;
      const double width = out.stereo ? out.detail_side[i] * spread(i) : 0;
      const double side =
          out.stereo ? (double(out.side[i]) - out.detail_side[i]) * spread(i) : 0;
      first[i] += (rest + side) * g * left_gain(i);
      band->left[i] += (selected + width) * g * left_gain(i);
      if (second) {
        (*second)[i] += (rest - side) * g * right_gain(i);
        band->right[i] += (selected - width) * g * right_gain(i);
      }
    }
  }
  // sends tap the same level and pan ramps as the audible outlet.
  // each destination is a private copy until the envelope has played.
  for (const auto& copy : copies) {
    auto& to = buffers[copy.target];
    auto* r = right ? &to.right : nullptr;
    if (copy.port != source_port::band) {
      add(out.audio, out.side, to.left, r, volume);
    }
    if (copy.port != source_port::full) {
      const ramp scale =
          copy.port == source_port::band ? volume : ramp{-volume.start, -volume.step};
      add(out.detail, out.detail_side, to.left, r, scale);
    }
  }
}
} // namespace knf::dsp
