#include "knf/player/program.hpp"

#include <utility>

namespace knf::player {

bool program::build_listeners() {
  if (sound.listeners.size() > sound.modulators.size()) {
    return false;
  }

  std::bitset<limits::modulators> assigned;
  for (const auto& link : sound.listeners) {
    const auto mod = std::ranges::find(sound.modulators, link.follower, &module_spec::id);
    if (mod == sound.modulators.end() || mod->kind() != module_kind::follower) {
      return false;
    }
    const auto slot = unsigned(mod - sound.modulators.begin());
    if (assigned[slot]) {
      return false;
    }
    assigned.set(slot);

    const auto found = std::ranges::find(followed, link.part, &followed_part::part);
    auto& input = found == followed.end() ? followed.emplace_back(link.part) : *found;
    input.listeners.emplace_back(*mod, slot);
  }

  // share one stereo sum per part. only take addresses once the layout is final.
  for (auto& input : followed) {
    const auto source =
        std::ranges::find(paths, input.part, [](const path& p) { return p.data.settings.id; });
    if (source == paths.end()) {
      return false;
    }
    source->follower_tap = &input.audio;
  }
  return true;
}

void program::reset_listeners(const program* previous) noexcept {
  std::span<const followed_part> prior;
  if (previous) {
    prior = previous->listened_parts();
  }
  for (auto& input : followed) {
    const auto part = std::ranges::find(prior, input.part, &followed_part::part);
    std::span<const followed_part::reading> listeners;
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

void followed_part::publish() noexcept {
  // hold the preceding interval's peak for every note, even when listening
  // to the part being modulated or rendering in short host buffers.
  for (auto& listener : listeners) {
    auto& state = listener.state;
    state.value = std::exchange(state.pending, 0.);
  }
}

void followed_part::sample(double rate, unsigned frames) noexcept {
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
