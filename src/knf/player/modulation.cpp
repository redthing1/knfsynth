#include "knf/player/modulation.hpp"
#include "knf/dsp/contour.hpp"
#include "knf/dsp/signal.hpp"

#include <algorithm>

namespace knf::player {
namespace {

constexpr unsigned absent = input_count + limits::modulators;

unsigned slot(node_id id, std::span<const module_spec> mods) noexcept {
  for (unsigned i = 0; i < input_count; ++i) {
    if (ids::inputs[i] == id) {
      return i;
    }
  }
  for (unsigned i = 0; i < mods.size(); ++i) {
    if (mods[i].id == id) {
      return input_count + i;
    }
  }
  return absent;
}

double sample(const module_spec* source, double value, const envelope_time* part) noexcept {
  if (part && source && is_envelope(source->kind()) && source->base.clock()) {
    return source->base.on() ? part->sample(*source) : 0;
  }
  return value;
}

part_trigger begin_part(const control_values& amp, envelope_time key) noexcept {
  const double start = amp.gate() ? key.gate : 0;
  const double duration = amp.duration() * .01;
  const double gate =
      signal::gate_length(amp.length(), amp.gate(), key.gate, amp.wait(), duration);
  envelope_time local{key.age - start - amp.wait(), std::max(0., gate - amp.wait())};
  if (duration != 1.) {
    local.age /= duration;
    local.gate /= duration;
  }
  return {amp, gate, local};
}
} // namespace

double envelope_time::sample(const module_spec& shape) const noexcept {
  if (shape.kind() == module_kind::contour) {
    const auto& line = drawing_as<contour_shape>(shape.drawing);
    return signal::contour(shape.base, line, age, gate);
  }
  return signal::envelope(shape.base, gate)(age);
}

bool target::connect(const route& link, std::span<const module_spec> mods) {
  const auto parameters = ports(module->kind());
  if (link.to != module->id || link.port >= parameters.size()) {
    return false;
  }

  const auto& port = parameters[link.port];
  if (!port.span) {
    return false;
  }
  for (auto scope : {stroke::shared, stroke::main, stroke::alternate}) {
    if (std::abs(link.settings.values(scope).amount()) > port.span) {
      return false;
    }
  }

  const auto from = slot(link.from, mods);
  const auto via = slot(link.via, mods);
  if (from == absent || (link.via && via == absent)) {
    return false;
  }

  auto group = std::find_if(groups.begin(), groups.end(), [&](const auto& g) {
    return g.port == &port;
  });
  if (group == groups.end()) {
    groups.push_back({&port, {}});
    group = groups.end() - 1;
  }

  const auto* source = from < input_count ? nullptr : &mods[from - input_count];
  const bool bipolar =
      link.from == ids::random || (source && source->kind() == module_kind::lfo);
  const auto* via_source =
      via < input_count || via == absent ? nullptr : &mods[via - input_count];
  group->incoming.push_back({&link.settings, source, via_source, from, via, bipolar});
  return true;
}

double target::connection::amount(stroke scope, input in) const noexcept {
  const auto& settings = route->values(scope);
  if (!settings.on() ||
      (source && source->kind() != module_kind::macro && !source->base.on())) {
    return 0;
  }

  auto depth = [&](const modulation_frame& frame) {
    const double value = sample(source, frame.values[from], in.part);
    const double scale = via == absent ? 1 : sample(via_source, frame.values[via], in.part);
    return settings.amount() * signal::response(settings, value, scale, bipolar);
  };

  if (!in.chord || !settings.follow()) {
    return depth(*in.note);
  }
  if (settings.follow() == 1) {
    return in.chord->held ? depth(*in.chord->held) : 0;
  }

  // keep the source and its via input on the same note. preserve the
  // winning response's sign, with the newer voice winning a tie.
  double strongest = 0;
  for (unsigned i = 0; i < in.chord->count; ++i) {
    const double candidate = depth(*in.chord->sounding[i]);
    if (std::abs(candidate) > std::abs(strongest)) {
      strongest = candidate;
    }
  }
  return strongest;
}

bool target::group::timing() const noexcept {
  return port->field == param::wait || port->field == param::length ||
         port->field == param::duration;
}

bool target::moves_gate() const noexcept {
  return std::ranges::any_of(groups, [](const auto& group) {
    return group.timing() && group.port->field != param::duration;
  });
}

void target::group::apply(control_values& values, stroke scope, input in) const noexcept {
  // clamp once, so a second route can pull the sum back into range.
  double total = 0;
  for (const auto& source : incoming) {
    total += source.amount(scope, in);
  }
  const auto field = port->field;
  values[field] = signal::modulate(*port, values[field], total);
}

part_trigger target::trigger(
    control_values& adjusted, stroke scope, const modulation_frame& frame, double duration
) const noexcept {
  const auto& base = module->values(scope);
  if (groups.empty() && (!duration || duration == base.duration())) {
    return begin_part(base, frame.key);
  }

  // only key time can define the part's clock. a held note keeps its original
  // duration even when automation changes before a delayed part sounds.
  adjusted = base;
  if (duration) {
    adjusted[param::duration] = duration;
  }
  for (const auto& group : groups) {
    if (group.timing() && !(duration && group.port->field == param::duration)) {
      group.apply(adjusted, scope, {&frame});
    }
  }
  const auto trigger = begin_part(adjusted, frame.key);
  for (const auto& group : groups) {
    if (!group.timing()) {
      group.apply(adjusted, scope, {&frame, &trigger.local});
    }
  }
  return trigger;
}

module_view target::evaluate(control_values& adjusted, stroke scope, input in) const noexcept {
  const auto& base = module->values(scope);
  const auto& drawing = module->shape(scope);
  if (!in.note || groups.empty()) {
    return {base, drawing};
  }

  adjusted = base;
  for (const auto& group : groups) {
    group.apply(adjusted, scope, in);
  }
  return {adjusted, drawing};
}

} // namespace knf::player
