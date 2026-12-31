#include "host/native/session.hpp"

#include <algorithm>

namespace knf::host {
static_assert(std::atomic<sound*>::is_always_lock_free);

namespace {
using player::phase_copy;

std::vector<phase_copy> compose_splits(
    const player::program& next,
    std::span<const phase_copy> pending,
    std::span<const phase_copy> direct
) {
  std::vector<phase_copy> result;
  result.reserve(pending.size() + direct.size());
  for (auto split : direct) {
    const auto parent = std::ranges::find(pending, split.from, &phase_copy::to);
    if (parent != pending.end()) {
      split.from = parent->from;
    }
    result.push_back(split);
  }

  // undo may remove a destination before the player ever hears it.
  for (auto split : pending) {
    const auto* target = next.find(split.to);
    if (target && (is_source(target->kind()) || target->kind() == module_kind::repeat) &&
        std::ranges::find(direct, split.to, &phase_copy::to) == direct.end()) {
      result.push_back(split);
    }
  }
  return result;
}
} // namespace

bool session::load(std::string file, const wave_sources& waves) {
  return offer(sound::open(fixed, std::move(file), waves), true);
}

bool session::revise(std::string file, revision_options options, const wave_sources& waves) {
  if (!selected) {
    return false;
  }
  auto next = sound::open(
      selected->kind,
      std::move(file),
      waves,
      options.reuse ? selected.get() : nullptr,
      {.previous = &tables, .samples = &selected->samples->audio}
  );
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

bool session::replace_queued(sound& next) {
  auto* waiting = queued.load(std::memory_order_acquire);
  if (waiting && waiting->stamp.preset == next.stamp.preset && !waiting->phases.empty()) {
    // only the immutable origins are safe to read. the player can take the graph at any time.
    auto phases = compose_splits(*next.graph, waiting->phases, next.phases);
    phases.swap(next.phases);
    if (queued.compare_exchange_strong(waiting, &next, std::memory_order_acq_rel)) {
      return true;
    }

    // the player already took that split. the new copy now has its own phase.
    phases.swap(next.phases);
  }
  return queued.exchange(&next, std::memory_order_acq_rel) != nullptr;
}

// snapshot these handles before publication. a later gesture may replace
// a shape inside the playing graph while the producer prepares its next edit.
void session::retain_tables(const player::program& program) {
  tables.clear();
  for (const auto& part : program.parts()) {
    for (const auto& source : part.sources) {
      const auto& spec = source.controls.spec();
      if (spec.kind() == module_kind::table) {
        tables.emplace(std::pair{spec.id, stroke::shared}, spec.drawing);
        if (spec.has_strokes()) {
          for (auto scope : {stroke::main, stroke::alternate}) {
            tables.emplace(std::pair{spec.id, scope}, spec.shape(scope));
          }
        }
      }
    }
  }
}

drawing_data* session::last_table(node_id id, stroke scope) noexcept {
  const auto it = tables.find({id, scope});
  return it != tables.end() ? &it->second : nullptr;
}

bool session::offer(std::unique_ptr<sound> next, bool restart) {
  if (!next) {
    return false;
  }
  // if a preset load and a live edit arrive together, the first audio
  // block must still distinguish that new preset from the one being played.
  retain_tables(*next->graph);
  next->stamp = selected ? selected->stamp : version{};
  ++next->stamp.revision;
  if (restart) {
    ++next->stamp.preset;
  }
  if (!output.synth) {
    output.active = next.get();
  } else if (!replace_queued(*next)) {
    // the previous offer was taken. keep its storage on the main thread
    // until the audio thread takes another one.
    retained = std::move(selected);
  }
  selected = std::move(next);
  return true;
}

std::unique_ptr<player::program> session::prepare_audition(
    std::string_view file, bool reuse, audition_scope scope, const wave_sources& waves
) const {
  if (!selected || file.size() + waves.reserved() > limits::file_bytes) {
    return {};
  }
  const document::editor_material material{
      .previous = &tables, .cycles = waves.cycles(), .samples = &selected->samples->audio
  };
  auto next = reuse ? document::snapshot(file, selected->samples->audio, true, material)
                    : document::open(file, nullptr, material);
  const bool compatible =
      scope == audition_scope::sound ? selected->same_device(next) : selected->matches(next);
  if (!compatible) {
    return {};
  }
  return std::move(next.sound);
}

void session::remember_view(std::string state) {
  if (selected) {
    selected->editor_view = std::move(state);
  }
}

bool session::remember(std::string file, const wave_sources& waves) {
  // a completed value gesture already reached the player. only the saved
  // document changes. leave the graph and all voice memory alone.
  if (!selected || !selected->can_link(file, waves.reserved())) {
    return false;
  }
  if (!output.synth) {
    return revise(std::move(file), {.reuse = true}, waves);
  }
  const auto info = document::snapshot(
      file, selected->samples->audio, false, {.previous = &tables, .cycles = waves.cycles()}
  );
  if (!selected->matches(info)) {
    return false;
  }
  selected->file = std::move(file);
  selected->waves = waves;
  selected->editor_view.clear();
  selected->linked = true;
  return true;
}

parameter::binding session::publish(const player::edit& change) noexcept {
  if (change.scope != stroke::shared || !change.id || !change.value) {
    return {};
  }
  for (auto& control : selected->parameters) {
    if (control.node == change.id && control.port == change.port &&
        accepts(*control.field, *change.value)) {
      control.write(*change.value);
      return control.value;
    }
  }
  return {};
}

bool session::activate(double rate, player::note_listener* listener) {
  if (output.synth || !selected ||
      !(rate >= player::instrument::minimum_rate && rate <= player::instrument::maximum_rate)) {
    return false;
  }
  if (!selected->graph) {
    const document::editor_material material{
        .previous = &tables,
        .cycles = selected->waves.cycles(),
        .samples = &selected->samples->audio
    };
    auto decoded =
        selected->linked
            ? document::snapshot(selected->file, selected->samples->audio, true, material)
            : document::open(selected->file, &selected->samples->audio, material);
    selected->graph = std::move(decoded.sound);
    if (!selected->graph) {
      return false;
    }
    retain_tables(*selected->graph);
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
    selected->original_settings.clear();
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
