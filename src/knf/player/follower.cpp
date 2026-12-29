#include "knf/player/program.hpp"

#include <utility>

namespace knf::player {

bool program::build_listeners() {
  if (sound.listeners.size() > sound.modulators.size() + bus.size()) {
    return false;
  }

  // a null sidechain reads the processor's own input. an empty external
  // input stays silent even when a loud signal runs through the processor.
  static constexpr dsp::stereo silence{};
  taps.reserve(std::min(sound.listeners.size(), paths.size()));
  std::bitset<limits::modulators> assigned;
  for (const auto& link : sound.listeners) {
    const auto source =
        std::ranges::find(paths, link.part, [](const path& p) { return p.data.settings.id; });
    const auto receiver = index.find(link.listener);
    if (receiver == index.end() || (link.part && source == paths.end())) {
      return false;
    }
    if (link.part && !source->tap) {
      source->tap = &taps.emplace_back(link.part);
    }

    const auto& node = receiver->second;
    if (has_detector(node.module->kind())) {
      if (node.processor->sidechain) {
        return false;
      }
      node.processor->sidechain = link.part ? &source->tap->audio : &silence;
    } else if (link.part && node.module->kind() == module_kind::follower) {
      const auto slot = unsigned(node.module - sound.modulators.data());
      if (assigned[slot]) {
        return false;
      }
      assigned.set(slot);
      source->tap->listeners.emplace_back(*node.module, slot);
    } else {
      return false;
    }
  }
  return true;
}

void program::reset_listeners(const program* previous) noexcept {
  for (auto& output : movements.outputs) {
    output.value = 0;
    output.active = false;
  }
  std::span<const part_tap> prior;
  if (previous) {
    prior = previous->listened_parts();
  }
  for (auto& input : taps) {
    const auto part = std::ranges::find(prior, input.part, &part_tap::part);
    std::span<const part_tap::reading> listeners;
    if (part != prior.end()) {
      listeners = part->listeners;
    }

    // an audition can return a used graph. only keep an envelope if both
    // the listener and its input still match, regardless of list order.
    for (auto& listener : input.listeners) {
      const auto old = std::ranges::find(listeners, listener.settings.id, [](const auto& r) {
        return r.settings.id;
      });
      listener.state = {};
      if (old != listeners.end() && old->settings.base.on() && listener.settings.base.on()) {
        listener.state = old->state;
      }
    }
  }
}

void part_tap::publish() noexcept {
  // hold the preceding interval's peak for every note, even when listening
  // to the part being modulated or rendering in short host buffers.
  for (auto& listener : listeners) {
    auto& state = listener.state;
    state.value = std::exchange(state.pending, 0.);
  }
}

void part_tap::finish(double rate, unsigned frames) noexcept {
  if (listeners.empty()) {
    audio.clear(frames);
    return;
  }
  // all detectors share the same full-wave signal. keep antiphase
  // channels audible to the detector by taking the larger magnitude.
  float peak = 0;
  for (unsigned i = 0; i < frames; ++i) {
    const auto magnitude = std::max(std::abs(audio.left[i]), std::abs(audio.right[i]));
    audio.left[i] = std::isfinite(magnitude) ? magnitude : 0;
    peak = std::max(peak, audio.left[i]);
  }

  for (auto& listener : listeners) {
    const auto& m = listener.settings.base;
    auto& state = listener.state;
    if (!m.on()) {
      state = {};
      continue;
    }
    state.input_peak = std::max(state.input_peak, double(peak));
    state.output_peak = std::max(state.output_peak, state.value);
    if (!peak && state.detector.silent()) {
      continue;
    }

    state.detector.tune(m, rate);
    for (unsigned i = 0; i < frames; ++i) {
      state.pending = std::max(state.pending, state.detector.step(audio.left[i]));
    }
  }
  audio.clear(frames);
}

} // namespace knf::player
