#include "knf/player/modulation.hpp"
#include "knf/dsp/contour.hpp"
#include "knf/dsp/signal.hpp"

#include <algorithm>
#include <limits>

namespace knf::player {

target::origin modulation_plan::find(node_id id, bool continuous) const noexcept {
  for (unsigned i = 0; i < input_count; ++i) {
    if (ids::inputs[i] == id) {
      return {
          .slot = i, .interpolate = continuous && (id == ids::wheel || id == ids::pressure)
      };
    }
  }
  for (unsigned i = 0; i < nodes.size(); ++i) {
    if (nodes[i].spec().id == id) {
      return {input_count + i, &nodes[i]};
    }
  }
  const auto it = std::ranges::find(outputs, id, &control_output::id);
  return {.output = it == outputs.end() ? nullptr : &*it};
}

bool target::origin::active() const noexcept {
  if (output) {
    return output->active;
  }
  return !node || node->spec().kind() == module_kind::macro || node->spec().base.on();
}

double target::origin::read(const modulation_frame& frame, const input& in) const noexcept {
  if (slot == absent) {
    return output ? output->value : 1;
  }
  if (slot == stack_slot) {
    return in.part ? in.part->state.position.index : 0;
  }
  if (interpolate) {
    return frame.values[slot] + frame.offsets[slot];
  }
  return in.part && node ? node->sample(frame, slot, *in.part) : frame.values[slot];
}

namespace {
constexpr double unmeasured = std::numeric_limits<double>::quiet_NaN();

bool sets_timing(param field) noexcept {
  return field == param::wait || field == param::length || field == param::duration;
}

// apply visits every link in prepared order, including disabled ones.
struct duration_capture final : modulation_sink {
  double* next;

  explicit duration_capture(std::span<double> row) noexcept : next(row.data()) {}

  void contribution(node_id, double amount) noexcept override {
    *next++ = amount;
  }
};

part_trigger begin_part(
    const control_values& amp, const envelope_time& key, held_beats beats, part_state state
) noexcept {
  const double start = amp.gate() ? key.gate : 0;
  const double duration = amp.duration() * .01;
  const double gate =
      signal::gate_length(amp.length(), amp.gate(), key.gate, amp.wait(), duration);
  envelope_time local{key.age - start - amp.wait(), std::max(0., gate - amp.wait())};
  if (duration != 1.) {
    local.age /= duration;
    local.gate /= duration;
  }
  if (local.age == key.age && local.gate == key.gate && duration == 1.) {
    local.beats = key.beats;
  } else {
    local.beats = beats;
    if (state.time) {
      local.beats.advance(*state.time, local.age, local.gate, duration);
    }
  }
  return {amp, gate, part_clock(local, state)};
}
} // namespace

double envelope_time::sample(module_view shape) const noexcept {
  if (shape.kind() == module_kind::contour) {
    const auto& line = drawing_as<contour_shape>(shape.drawing);
    const double held = shape.values.sync() && age >= 0
                            ? beats.sampled * (60000. / catalog::reference_bpm)
                            : std::min(age, gate);
    return signal::contour(shape.values, line, held, age - gate);
  }
  return signal::envelope(shape.values, gate)(age);
}

double target::envelope(
    const modulation_frame& frame, envelope_time time, const part_clock* part
) const noexcept {
  if (!module->base.on()) {
    return 0;
  }
  if (groups.empty()) {
    return time.sample({module->base, module->drawing});
  }
  // settings are resolved on the key clock. the same movement may
  // then be sampled at several delayed or stretched part times.
  control_values current;
  return time.sample(read(current, stroke::shared, frame, part));
}

bool target::remembers_input() const noexcept {
  return remembers_motion(module->kind()) || reads_trigger(module->base) ||
         reads_beat(module->base) || song_contour(module->base);
}

bool target::transforms_input() const noexcept {
  const auto kind = module->kind();
  if (kind == module_kind::contour) {
    const auto mode = contour_mode(unsigned(module->base.mode()));
    return mode == contour_mode::scan || remembers_input();
  }
  return processes_motion(kind) || kind == module_kind::combine;
}

double target::transform(const modulation_frame& frame, const part_clock* part) const noexcept {
  if (!module->base.on()) {
    return 0;
  }
  control_values current;
  const auto source = read(current, stroke::shared, frame, part);
  if (source.kind() == module_kind::combine) {
    return signal::combine(source.values);
  }
  if (source.kind() == module_kind::steps) {
    return source.values[step_cells[step_at(source.values)]] * .01;
  }
  return signal::contour_level(
      drawing_as<contour_shape>(source.drawing), source.values.seek() * .01, contour_mode::scan
  );
}

double target::sample(
    const modulation_frame& frame, unsigned slot, const part_clock& part
) const noexcept {
  const unsigned i = slot - input_count;
  const bool stacked = part.state.position.count > 1 && frame.per_member[i];
  if (part.key_time && !stacked) {
    return frame.values[slot];
  }
  // A delayed attack can be on a different portion of an envelope on
  // every layer. Meter reads have no render time and only see the result.
  if (remembers_input()) {
    if ((!stacked && !frame.per_part[i]) || memory >= part.state.movements.size()) {
      return frame.values[slot];
    }
    auto& history = part.state.movements[memory].history[part.state.voice];
    if (part.state.time && part.age >= 0 && history.at != part.state.time->first) {
      control_values current;
      const auto input = read(current, stroke::shared, frame, &part);
      const auto& time = *part.state.time;
      history.step(input, time, &module->base, frame.history[i].accent);
    }
    return history.value;
  }
  const bool transform_input = transforms_input();
  const bool local =
      transform_input ? uses_part_clock : is_envelope(module->kind()) && module->base.clock();
  if (!local && !stacked) {
    return frame.values[slot];
  }
  if (!part.ready[i]) {
    // A local clock must rearm after a spell in Input or Scan, too.
    if (part.state.time && memory < part.state.movements.size()) {
      auto& history = part.state.movements[memory].history[part.state.voice];
      if (history.clock) {
        history = {};
      }
    }
    if (transform_input) {
      part.values[i] = transform(frame, &part);
    } else {
      const envelope_time& clock = module->base.clock() ? part : frame.key;
      part.values[i] = envelope(frame, clock, stacked ? &part : nullptr);
    }
    part.ready.set(i);
  }
  return part.values[i];
}

bool target::connect(const route& link, const modulation_plan& plan) {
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

  // Clocks, captures and impacts use the exact input. Continuous sound
  // controls also follow the path between controller readings.
  const auto kind = module->kind();
  const bool continuous = !is_modulator(kind) && !is_impact_source(kind) && !port.discrete &&
                          port.field != trigger_port(kind) && !sets_timing(port.field);
  const auto from = plan.find(link.from, continuous);
  const auto via = plan.find(link.via, continuous);
  if (!from || (link.via && !via)) {
    return false;
  }

  auto group = std::find_if(groups.begin(), groups.end(), [&](const auto& g) {
    return g.port == &port;
  });
  if (group == groups.end()) {
    groups.push_back({&port, {}});
    group = groups.end() - 1;
  }

  const bool bipolar = link.from == ids::random || link.from == ids::stackIndex ||
                       (from.node && is_bipolar(from.node->spec().kind()));
  group->incoming.push_back({&link.settings, from, via, bipolar});
  return true;
}

double target::connection::amount(stroke scope, input in) const noexcept {
  const auto& settings = route->values(scope);
  if (!settings.on() || !from.active()) {
    return 0;
  }

  auto depth = [&](const modulation_frame& frame) {
    const double value = from.read(frame, in);
    const double scale = via.read(frame, in);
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

std::span<double> target::group::row(unsigned slot) const noexcept {
  const auto width = incoming.size();
  return std::span(held).subspan(slot * width, width);
}

void target::group::recall(modulation_sink& sink, unsigned slot) const noexcept {
  const auto amounts = row(slot);
  for (unsigned i = 0; i < amounts.size(); ++i) {
    if (std::isfinite(amounts[i])) {
      sink.contribution(incoming[i].route->id, amounts[i]);
    }
  }
}

const target::group* target::group_for(param field) const noexcept {
  const auto it = std::ranges::find_if(groups, [field](const auto& group) {
    return group.port->field == field;
  });
  return it == groups.end() ? nullptr : &*it;
}

void target::prepare_duration(unsigned slots) {
  if (auto* group = group_for(param::duration)) {
    group->held.assign(slots * group->incoming.size(), unmeasured);
  }
}

void target::inherit_duration(const target& previous) noexcept {
  const auto* to = group_for(param::duration);
  if (!to) {
    return;
  }

  // a new route did not shape an old strike. keep that distinct from a measured zero.
  std::ranges::fill(to->held, unmeasured);
  const auto* from = previous.group_for(param::duration);
  if (!from) {
    return;
  }
  const auto slots = std::min(
      to->held.size() / to->incoming.size(), from->held.size() / from->incoming.size()
  );
  const auto id = [](const connection& link) { return link.route->id; };
  for (unsigned i = 0; i < to->incoming.size(); ++i) {
    const auto source = std::ranges::find(from->incoming, id(to->incoming[i]), id);
    if (source == from->incoming.end()) {
      continue;
    }
    const auto j = source - from->incoming.begin();
    for (unsigned slot = 0; slot < slots; ++slot) {
      to->row(slot)[i] = from->row(slot)[j];
    }
  }
}

void target::group::apply(
    control_values& values, stroke scope, input in, modulation_sink* sink
) const noexcept {
  // clamp once, so a second route can pull the sum back into range.
  double total = 0;
  for (const auto& source : incoming) {
    const double amount = source.amount(scope, in);
    total += amount;
    if (sink) {
      sink->contribution(source.route->id, amount);
    }
  }
  const auto field = port->field;
  values[field] = signal::modulate(*port, values[field], total);
}

part_trigger target::trigger(
    control_values& adjusted,
    stroke scope,
    const modulation_frame& frame,
    double duration,
    held_beats beats,
    part_state state,
    modulation_sink* sink
) const noexcept {
  const auto& base = module->values(scope);
  if (groups.empty() && (!duration || duration == base.duration())) {
    return begin_part(base, frame.key, beats, state);
  }

  // only key time can define the part's clock. a held note keeps its original
  // duration even when automation changes before a delayed part sounds.
  adjusted.copy_ports(base);
  if (duration) {
    adjusted[param::duration] = duration;
  }
  // stack position and its transforms already exist at key time. a local
  // clock and its movement history start only once timing is known.
  std::optional<part_clock> before;
  input key{&frame};
  for (const auto& group : groups) {
    if (!sets_timing(group.port->field)) {
      continue;
    }
    if (group.port->field == param::duration && duration) {
      if (sink && !group.held.empty()) {
        group.recall(*sink, state.voice);
      }
      continue;
    }
    if (state.position.count > 1 && !key.part) {
      key.part = &before.emplace(frame.key, state.position);
    }
    if (group.port->field != param::duration) {
      group.apply(adjusted, scope, key, sink);
    } else if (!sink && state.time && !group.held.empty()) {
      duration_capture capture(group.row(state.voice));
      group.apply(adjusted, scope, key, &capture);
    } else {
      group.apply(adjusted, scope, key, nullptr);
    }
  }
  const auto trigger = begin_part(adjusted, frame.key, beats, state);
  for (const auto& group : groups) {
    if (!sets_timing(group.port->field)) {
      group.apply(adjusted, scope, {&frame, &trigger.local}, sink);
    }
  }
  return trigger;
}

module_view target::evaluate(
    control_values& adjusted, stroke scope, input in, modulation_sink* sink
) const noexcept {
  const auto& base = module->values(scope);
  const auto& drawing = module->shape(scope);
  if (!in.note || groups.empty()) {
    return {base, drawing};
  }

  adjusted.copy_ports(base);
  for (const auto& group : groups) {
    group.apply(adjusted, scope, in, sink);
  }
  return {adjusted, drawing};
}

modulation_plan::modulation_plan(std::span<const module_spec> mods) {
  nodes.reserve(mods.size());
  for (const auto& mod : mods) {
    nodes.emplace_back(mod);
  }
}

bool modulation_plan::schedule() {
  enum class visit { fresh, visiting, ready };
  if (nodes.size() > limits::modulators) {
    return false;
  }
  std::array<visit, limits::modulators> state{};
  order.clear();
  order.reserve(nodes.size());

  const auto add = [&](const auto& self, unsigned i) -> bool {
    if (state[i] != visit::fresh) {
      return state[i] == visit::ready;
    }
    state[i] = visit::visiting;
    // even disabled assignments must be safe to enable on the audio thread.
    for (const auto& group : nodes[i].groups) {
      for (const auto& link : group.incoming) {
        for (const unsigned source : {link.from.slot, link.via.slot}) {
          if (source < input_count || source == target::origin::absent) {
            nodes[i].uses_stack |= source == stack_slot;
            continue;
          }
          const auto dependency = source - input_count;
          if (!self(self, dependency)) {
            return false;
          }
          nodes[i].uses_stack |= nodes[dependency].uses_stack;
          // A contour can switch between key time and an external
          // input while playing. Reserve space for either in advance.
          const auto kind = nodes[i].spec().kind();
          if (kind == module_kind::combine || kind == module_kind::contour ||
              processes_motion(kind)) {
            const auto& parent = nodes[dependency];
            nodes[i].uses_part_clock |=
                is_envelope(parent.spec().kind()) || parent.uses_part_clock;
          }
        }
      }
    }
    const auto kind = nodes[i].spec().kind();
    if ((nodes[i].uses_part_clock || nodes[i].uses_stack) &&
        (remembers_motion(kind) || has_hit_clock(kind))) {
      nodes[i].memory = unsigned(memories.size());
      memories.push_back(nodes[i].spec().id);
    }
    state[i] = visit::ready;
    order.push_back(i);
    return true;
  };
  for (unsigned i = 0; i < nodes.size(); ++i) {
    if (!add(add, i)) {
      return false;
    }
  }
  return true;
}

} // namespace knf::player
