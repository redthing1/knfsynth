#include "knf/patch/module.hpp"

#include <cmath>
#include <utility>

namespace knf {

bool accepts(const port_info& port, double value) noexcept {
  if (!std::isfinite(value)) {
    return false;
  }

  if (port.discrete && std::trunc(value) != value) {
    return false;
  }

  // a route's range comes from the destination port.
  return port.field == param::amount || (port.minimum <= value && value <= port.maximum);
}

bool module_spec::valid() const noexcept {
  if (trigger_from && kind() != module_kind::take && !has_hit_clock(kind())) {
    return false;
  }
  if (!id || ports(kind()).empty() || !valid_drawing(kind(), drawing)) {
    return false;
  }

  for (const auto& parameter : ports(kind())) {
    if (!accepts(parameter, base[parameter.field])) {
      return false;
    }
  }

  for (const auto& local : strokes) {
    if (!std::holds_alternative<std::monostate>(local.drawing) &&
        !valid_drawing(kind(), local.drawing)) {
      return false;
    }
  }
  return true;
}

void module_spec::prepare_tables() {
  const auto finish = [](drawing_data& data) {
    if (const auto* request = std::get_if<table_recipe>(&data)) {
      auto job = **request;
      data = make_drawing(std::move(job).complete());
    }
  };
  finish(drawing);
  for (auto& local : strokes) {
    finish(local.drawing);
  }
}

void module_spec::enable_strokes() {
  if (!strokes.empty()) {
    return;
  }

  strokes.resize(2);
  for (auto& local : strokes) {
    local.values = base;
  }
}

// an inherited setting and an override equal to the shared value sound
// the same now, but only the former should follow the next shared edit.
std::optional<double> module_spec::stored(unsigned index, stroke scope) const noexcept {
  const auto fields = ports(kind());
  if (index >= fields.size() || unsigned(scope) > strokes.size()) {
    return std::nullopt;
  }
  if (scope != stroke::shared && !strokes[unsigned(scope) - 1].mask[index]) {
    return std::nullopt;
  }
  return values(scope)[fields[index].field];
}

bool module_spec::set(unsigned index, stroke scope, std::optional<double> value) noexcept {
  const auto parameters = ports(kind());
  if (index >= parameters.size() || unsigned(scope) > strokes.size()) {
    return false;
  }

  const auto& port = parameters[index];
  if (value && !accepts(port, *value)) {
    return false;
  }

  const auto field = port.field;

  if (scope != stroke::shared) {
    auto& local = strokes[unsigned(scope) - 1];
    local.mask[index] = value.has_value();
    local.values[field] = value.value_or(base[field]);
    return true;
  }

  if (!value) {
    return false;
  }

  base[field] = *value;
  for (auto& local : strokes) {
    if (!local.mask[index]) {
      local.values[field] = *value;
    }
  }
  return true;
}

bool module_spec::exchange_drawing(stroke scope, drawing_data& data) noexcept {
  if (unsigned(scope) > strokes.size()) {
    return false;
  }

  const bool inherit = scope != stroke::shared && std::holds_alternative<std::monostate>(data);
  if (!inherit && !valid_drawing(kind(), data)) {
    return false;
  }

  auto& target = scope == stroke::shared ? drawing : strokes[unsigned(scope) - 1].drawing;
  target.swap(data);
  return true;
}

const control_values& module_spec::values(stroke scope) const noexcept {
  if (scope == stroke::shared || unsigned(scope) > strokes.size()) {
    return base;
  }

  return strokes[unsigned(scope) - 1].values;
}

const drawing_data& module_spec::shape(stroke scope) const noexcept {
  if (scope == stroke::shared || unsigned(scope) > strokes.size()) {
    return drawing;
  }

  const auto& local = strokes[unsigned(scope) - 1].drawing;
  return std::holds_alternative<std::monostate>(local) ? drawing : local;
}

} // namespace knf
