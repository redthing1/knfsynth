
#include "host/clap/plugin.hpp"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstring>

namespace knf::clap {
namespace {

uint32_t CLAP_ABI count(const clap_plugin_t* self) noexcept {
  return uint32_t(get(self).session.current().parameters.size());
}

bool CLAP_ABI info(const clap_plugin_t* self, uint32_t index, clap_param_info_t* out) noexcept {
  if (!out || index >= count(self)) {
    return false;
  }
  const auto& p = get(self).session.current().parameters[index];
  const auto& field = *p.field;
  *out = {};
  out->id = p.id;
  out->flags = CLAP_PARAM_IS_AUTOMATABLE | CLAP_PARAM_REQUIRES_PROCESS;
  if (field.discrete) {
    out->flags |= CLAP_PARAM_IS_STEPPED;
  }
  out->min_value = field.minimum;
  out->max_value = field.maximum;
  out->default_value = field.initial;
  const auto n = std::min(p.label.size(), sizeof(out->name) - 1);
  std::memcpy(out->name, p.label.data(), n);
  return true;
}

bool CLAP_ABI value(const clap_plugin_t* self, clap_id id, double* out) noexcept {
  const auto* p = get(self).session.current().find(id);
  if (!p || !out) {
    return false;
  }
  *out = p->value.load(std::memory_order_relaxed);
  return true;
}

bool CLAP_ABI
format(const clap_plugin_t* self, clap_id id, double x, char* out, uint32_t size) noexcept {
  const auto* p = get(self).session.current().find(id);
  if (!p || !out || !size || !std::isfinite(x)) {
    return false;
  }
  const auto unit = p->field->unit;
  auto [end, ec] = std::to_chars(out, out + size - 1, x);
  if (ec != std::errc{}) {
    return false;
  }
  if (!unit.empty()) {
    if (std::size_t(out + size - end) < unit.size() + 2) {
      return false;
    }
    *end++ = ' ';
    end = std::copy(unit.begin(), unit.end(), end);
  }
  *end = '\0';
  return true;
}

bool CLAP_ABI
parse(const clap_plugin_t* self, clap_id id, const char* text, double* out) noexcept {
  const auto* p = get(self).session.current().find(id);
  if (!p || !text || !out) {
    return false;
  }
  const auto* last = text + std::strlen(text);
  double x{};
  auto [end, ec] = std::from_chars(text, last, x);
  if (ec != std::errc{} || !accepts(*p->field, x)) {
    return false;
  }
  while (end != last && *end == ' ') {
    ++end;
  }
  if (end != last && std::string_view(end, last - end) != p->field->unit) {
    return false;
  }
  *out = x;
  return true;
}
} // namespace

const clap_plugin_params_t parameters{count, info, value, format, parse, flush};
} // namespace knf::clap
