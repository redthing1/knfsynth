#include "host/native/session.hpp"

namespace knf::host {
static_assert(std::atomic<sound*>::is_always_lock_free);

bool session::load(std::string file) {
  return offer(sound::open(fixed, std::move(file)), true);
}

bool session::revise(std::string file, revision_options options) {
  if (!selected) {
    return false;
  }
  auto next =
      sound::open(selected->kind, std::move(file), options.reuse ? selected.get() : nullptr);
  if (!next) {
    return false;
  }
  // keep the same cell even if automation arrives between this offer
  // and the first block that uses it. remapping a lane breaks the link.
  for (size_t i = 0; i < next->parameters.size(); ++i) {
    const auto& old = selected->parameters[i];
    auto& target = next->parameters[i];
    if (options.follow[i] && old.node == target.node && old.field == target.field) {
      target.value = old.value;
    }
  }
  next->phases = std::move(options.phases);
  return offer(std::move(next), false);
}

bool session::offer(std::unique_ptr<sound> next, bool restart) {
  if (!next) {
    return false;
  }
  // if a preset load and a live edit arrive together, the first audio
  // block must still distinguish that new preset from the one being played.
  next->stamp = selected ? selected->stamp : version{};
  ++next->stamp.revision;
  if (restart) {
    ++next->stamp.preset;
  }
  if (!output.synth) {
    output.active = next.get();
  } else if (!queued.exchange(next.get(), std::memory_order_acq_rel)) {
    // the previous offer was taken. keep its storage on the main thread
    // until the audio thread takes another one.
    retained = std::move(selected);
  }
  selected = std::move(next);
  return true;
}

std::unique_ptr<player::program> session::prepare_audition(
    std::string_view file, bool reuse, audition_scope scope
) const {
  if (!selected) {
    return {};
  }
  auto next =
      reuse ? document::snapshot(file, selected->samples->audio, true) : document::open(file);
  const bool compatible =
      scope == audition_scope::sound ? selected->same_device(next) : selected->matches(next);
  if (!compatible) {
    return {};
  }
  return std::move(next.sound);
}

bool session::remember(std::string file) {
  // a completed value gesture already reached the player. only the saved
  // document changes. leave the graph and all voice memory alone.
  if (!selected || !selected->can_link(file)) {
    return false;
  }
  if (!output.synth) {
    return revise(std::move(file), {.reuse = true});
  }
  const auto info = document::snapshot(file, selected->samples->audio, false);
  if (!selected->matches(info)) {
    return false;
  }
  selected->file = std::move(file);
  selected->linked = true;
  return true;
}

unsigned session::publish(const player::edit& change) noexcept {
  if (change.scope != stroke::shared || !change.id || !change.value) {
    return 0;
  }
  for (auto& control : selected->parameters) {
    if (control.node == change.id && control.port == change.port &&
        accepts(*control.field, *change.value)) {
      control.write(*change.value);
      return control.id;
    }
  }
  return 0;
}

bool session::activate(double rate, player::note_listener* listener) {
  if (output.synth || !selected ||
      !(rate >= player::instrument::minimum_rate && rate <= player::instrument::maximum_rate)) {
    return false;
  }
  if (!selected->graph) {
    auto decoded = selected->linked
                       ? document::snapshot(selected->file, selected->samples->audio, true)
                       : document::open(selected->file, &selected->samples->audio);
    selected->graph = std::move(decoded.sound);
    if (!selected->graph) {
      return false;
    }
  }
  output.synth = std::make_unique<player::instrument>(rate, listener);
  output.use(*selected);
  return true;
}

void session::deactivate() noexcept {
  queued.store(nullptr, std::memory_order_relaxed);
  output.synth.reset();
  output.listening = audition_scope::none;
  output.generation = 0;
  output.keys.reset();
  output.active = selected.get();
  if (selected) {
    selected->graph.reset();
  }
  retained.reset();
}

performance& session::begin_block() noexcept {
  if (queued.load(std::memory_order_acquire)) {
    output.use(*queued.exchange(nullptr, std::memory_order_acq_rel));
  }
  return output;
}
} // namespace knf::host
