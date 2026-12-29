#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/signal.hpp"

namespace knf::dsp {

void source_input::clear(unsigned n) noexcept {
  std::fill_n(phase.begin(), n, 0);
  std::fill_n(frequency.begin(), n, 0);
  std::fill_n(ring.begin(), n, 1);

  synced = false;
  window_count = 0;
  events = {};
  std::fill_n(sync.begin(), n, 0);
  std::fill_n(remaining.begin(), n, 0);
}

void source_input::add(
    const source_output& source,
    const control_values& driver,
    const control_values& wire,
    const render_slice& slice
) noexcept {
  const double depth = wire.depth() * .01;
  if (!driver.on() || !wire.on() || !depth) {
    return;
  }

  using oscillator_input::mode;
  const auto link = mode(unsigned(wire.link()));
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
            ? depth * oscillator_input::indexed_range * oscillator_rates(driver, slice).step
            : depth * oscillator_input::frequency_range / slice.rate;
    for (unsigned i = 0; i < slice.frames; ++i) {
      frequency[i] += source.audio[i] * cycles;
    }
    break;
  }
  case mode::sync:
    synced = true;
    if (wire.window() && source.clock && window_count < windows.size()) {
      windows[window_count++] = {source.clock, wire.window() * .01 * depth};
    }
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

void source_voices::prepare(module_kind kind, unsigned count, table_workspace* workspace) {
  outputs.resize(count);
  edits.reset();
  pulses.reset();
  orbit.reset();
  switch (kind) {
  case module_kind::table:
    engines.prepare<oscillator_bank>(count);
    edits = std::make_unique<table_edit>();
    edits->notes.resize(count);
    edits->workspace = workspace;
    break;
  case module_kind::pulse:
    engines.prepare<oscillator_bank>(count);
    pulses = std::make_unique<pulse_spectrum>();
    break;
  case module_kind::wave:
    engines.prepare<harmonic_voice>(count);
    break;
  case module_kind::noise:
    engines.prepare<noise_source>(count);
    break;
  case module_kind::contact:
    engines.prepare<contact_source>(count);
    break;
  case module_kind::field:
    engines.prepare<field_source>(count);
    break;
  case module_kind::bank:
    engines.prepare<partial_source>(count);
    break;
  case module_kind::take:
    engines.prepare<sample_source>(count);
    orbit = std::make_unique<sample_orbit::scan>();
    break;
  default:
    engines.prepare<oscillator_bank>(count);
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

namespace {

void choose_monitor(
    source_output& out,
    module_kind kind,
    unsigned outlet,
    double& heard_band,
    const render_slice& slice
) noexcept {
  if (source_voices::band_outlet(kind, outlet)) {
    // both sides are already playing. crossfade them without bringing
    // the rest of the patch back into the headphones.
    out.monitor = source_tap::detail;
    const double target = outlet == source_voices::selected_group ? 1. : 0.;
    if (heard_band < 0) {
      heard_band = target;
    }
    const double step =
        heard_band == target ? 0 : std::copysign(250 / slice.rate, target - heard_band);
    out.band_gain = {heard_band, step};
    heard_band = signal::unit(out.band_gain(slice.frames));
    return;
  }

  heard_band = -1;
  out.monitor = source_tap::full;
  if (outlet && kind == module_kind::contact) {
    out.monitor = source_tap::detail;
    out.band_gain = {1, 0};
  } else if (
      outlet && !out.member && (kind == module_kind::table || kind == module_kind::bank)
  ) {
    out.monitor = source_tap::preview;
  }
}

} // namespace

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
  const auto& m = model.values;
  if (!m.on()) {
    out.monitor = source_tap::full;
    std::fill_n(out.audio.begin(), slice.frames, 0);
    std::fill_n(out.wrap.begin(), slice.frames, 0);
    return;
  }

  choose_monitor(out, m.kind(), outlet, outputs[slot].heard_band, slice);
  const auto& shape = model.drawing;
  auto& cursor = outputs[slot].cursor;
  engines.visit(
      slot,
      [&](oscillator_bank& bank) {
        if (edits) {
          edits->render(slot, scope, outlet, split, bank, model, slice, input, out);
        } else {
          bank.render(model, slice, input, out, {.pulses = pulses.get()});
        }
        cursor = m.wander() ? bank.wander_cursor() : -1;
      },
      [&](harmonic_voice& wave) {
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
        const auto events = input ? input->events : std::span<const trigger_event>{};
        cursor =
            sample.render(m, drawing_as<recording>(shape), slice, *orbit, out, events, outlet);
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
  const auto read = [&](const sample_block& centre, const sample_block& width) {
    if (!out.stereo) {
      std::copy_n(centre.begin(), frames, tap.begin());
      return;
    }
    for (unsigned i = 0; i < frames; ++i) {
      tap[i] = centre[i] + side * width[i];
    }
  };
  switch (out.monitor) {
  case source_tap::full:
    read(out.audio, out.side);
    break;
  case source_tap::preview:
    read(out.preview, out.preview_side);
    break;
  case source_tap::detail:
    if (out.band_gain.start == 1 && !out.band_gain.step) {
      read(out.detail, out.detail_side);
      break;
    }
    for (unsigned i = 0; i < frames; ++i) {
      const auto weight = signal::unit(out.band_gain(i));
      const auto mix = [weight](double all, double band) {
        return std::lerp(all - band, band, weight);
      };
      const auto centre = mix(out.audio[i], out.detail[i]);
      const auto width = out.stereo ? mix(out.side[i], out.detail_side[i]) : 0;
      tap[i] = float(centre + side * width);
    }
    break;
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
