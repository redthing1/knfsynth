#include "knf/player/program.hpp"

#include <utility>

namespace knf::player {

bool program::build_listeners() {
  auto available = sound.modulators.size() + bus.size();
  for (const auto& layer : paths) {
    available += layer.sources.size();
  }
  if (sound.listeners.size() > available) {
    return false;
  }

  // a null sidechain reads the processor's own input. an empty external
  // input stays silent even when a loud signal runs through the processor.
  static constexpr dsp::stereo silence{};
  // Deduplicate by endpoint. Several processors can read the same pad,
  // and a layer can also supply an independent detector of its own.
  // A Receive meter reads both ends. All pointers into taps must stay valid.
  taps.reserve(2 * sound.listeners.size());
  streams.reserve(sound.listeners.size());
  const auto input = [&](node_id id) -> mix_tap* {
    const auto* endpoint = find(id);
    if (!endpoint || !is_mix_input(endpoint->kind())) {
      return nullptr;
    }
    const auto it = std::ranges::find(taps, id, &mix_tap::source);
    if (it != taps.end()) {
      return &*it;
    }
    auto& tap = taps.emplace_back(id);
    for (auto& path : paths) {
      if (path.data.in_mix(id)) {
        path.listeners.push_back(&tap.audio);
      }
    }
    return &tap;
  };

  std::bitset<limits::modulators> assigned;
  for (const auto& link : sound.listeners) {
    auto* source = link.source ? input(link.source) : nullptr;
    const auto receiver = index.find(link.listener);
    if (receiver == index.end() || (link.source && !source)) {
      return false;
    }

    const auto& node = receiver->second;
    if (source && is_live_source(node.module->kind())) {
      if (!node.generator || node.generator->stream || !node.owner ||
          node.owner->data.in_mix(link.source)) {
        return false;
      }
      auto* destination = input(node.owner->data.settings.id);
      if (!destination) {
        return false;
      }
      node.generator->stream = &streams.emplace_back(link.listener, source, destination);
      if (node.module->kind() == module_kind::soundboard) {
        node.generator->stream->bank = &node.generator->controls;
      }
      source->metered = destination->metered = true;
    } else if (has_detector(node.module->kind())) {
      if (!node.processor || node.processor->sidechain) {
        return false;
      }
      node.processor->sidechain = source ? &source->audio : &silence;
    } else if (source && node.module->kind() == module_kind::follower) {
      const auto slot = unsigned(node.module - sound.modulators.data());
      if (assigned[slot]) {
        return false;
      }
      assigned.set(slot);
      source->listeners.emplace_back(*node.module, slot);
    } else {
      return false;
    }
  }
  return order_paths();
}

// A pad is ready when all its layers have rendered. Group independent paths
// in one pass so the ordinary case still visits each note only once.
bool program::order_paths() {
  std::array<std::bitset<limits::parts>, limits::parts> upstream{};
  std::bitset<limits::parts> pending;
  for (unsigned i = 0; i < paths.size(); ++i) {
    pending.set(i);
    for (const auto& input : paths[i].sources) {
      if (!input.stream) {
        continue;
      }
      for (unsigned j = 0; j < paths.size(); ++j) {
        if (paths[j].data.in_mix(input.stream->from->source)) {
          upstream[i].set(j);
        }
      }
    }
  }
  do {
    auto& pass = passes.emplace_back();
    for (unsigned i = 0; i < paths.size(); ++i) {
      if (pending[i] && (upstream[i] & pending).none()) {
        pass.paths.push_back(i);
        for (auto& node : paths[i].sources) {
          if (node.stream && node.stream->bank) {
            pass.boards.push_back(node.stream);
          }
        }
      }
    }
    if (pass.paths.empty() && pending.any()) {
      return false; // cycle
    }
    for (const auto i : pass.paths) {
      pending.reset(i);
    }
  } while (pending.any());
  return true;
}

void program::reset_listeners(program* previous) noexcept {
  for (auto& output : movements.outputs) {
    output.value = 0;
    output.active = false;
  }
  for (auto& link : streams) {
    if (link.board) {
      link.board->reset();
    } else {
      link.tape.reset();
    }
    if (previous) {
      auto& links = previous->streams;
      const auto old = std::ranges::find(links, link.id, &receive_link::id);
      if (old != links.end() && old->from->source == link.from->source &&
          bool(link.board) == bool(old->board)) {
        std::swap(link.board, old->board);
        std::swap(link.tape, old->tape);
      }
    }
  }
  std::span<const mix_tap> prior;
  if (previous) {
    prior = previous->listened_mixes();
  }
  for (auto& input : taps) {
    input.maximum = 0;
    const auto match = std::ranges::find(prior, input.source, &mix_tap::source);
    input.audio = match != prior.end() ? match->audio : voice_sum{};
    std::span<const mix_tap::reading> listeners;
    if (match != prior.end()) {
      listeners = match->listeners;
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

void mix_tap::publish() noexcept {
  // hold the preceding interval's peak for every note, even when listening
  // to the part being modulated or rendering in short host buffers.
  for (auto& listener : listeners) {
    auto& state = listener.state;
    state.value = std::exchange(state.pending, 0.);
  }
}

void mix_tap::finish(double rate, unsigned frames) noexcept {
  if (listeners.empty() && !metered) {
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

  if (metered) {
    maximum = std::max(maximum, peak);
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
}

} // namespace knf::player
