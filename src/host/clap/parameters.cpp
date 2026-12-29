#include "host/clap/plugin.hpp"

#include <yyjson.h>

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstring>
#include <optional>
#include <string_view>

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
  const auto& field = p.domain();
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
  *out = p->to_host(p->read());
  return true;
}

// continuous controls share the editor's compact label at and between stops.
bool write_stop(std::string_view name, unsigned blend, char* out, uint32_t size) noexcept {
  const unsigned suffix = blend ? (blend < 10 ? 3 : 4) : 0;
  if (name.size() + suffix >= size) {
    return false;
  }
  out = std::copy(name.begin(), name.end(), out);
  if (blend) {
    *out++ = ' ';
    out = std::to_chars(out, out + 2, blend).ptr;
    *out++ = '%';
  }
  *out = '\0';
  return true;
}

bool CLAP_ABI
format(const clap_plugin_t* self, clap_id id, double x, char* out, uint32_t size) noexcept {
  const auto* p = get(self).session.current().find(id);
  if (!p || !out || !size || !accepts(p->domain(), x)) {
    return false;
  }
  x = p->from_host(x);
  const auto options = p->display->choices;
  if (!options.empty()) {
    const unsigned position = unsigned(std::round(100 * (x - p->field->minimum)));
    const unsigned index = (position + 99) / 100;
    return index < options.size() && write_stop(options[index], position % 100, out, size);
  }

  // retain the original precision on master controls and published macros.
  if (p->field != &p->domain() && !p->field->discrete) {
    const auto digits = std::max(p->display->digits, std::abs(x) < 1 ? 3u : 0u);
    const double scale = std::pow(10., int(digits));
    x = std::round(x * scale) / scale;
  }

  // the patch codec also handles decimal conversion on older standard libraries.
  yyjson_val number{};
  yyjson_set_real(&number, x);
  char buffer[40];
  const char* end = yyjson_write_number(&number, buffer);
  if (!end) {
    return false;
  }
  std::string_view digits(buffer, end - buffer);
  if (digits.ends_with(".0")) {
    digits.remove_suffix(2);
  }

  const auto unit = p->display->unit;
  const auto length = digits.size() + (unit.empty() ? 0 : unit.size() + 1);
  if (size <= length) {
    return false;
  }
  out = std::copy(digits.begin(), digits.end(), out);
  if (!unit.empty()) {
    *out++ = ' ';
    out = std::copy(unit.begin(), unit.end(), out);
  }
  *out = '\0';
  return true;
}

std::optional<double> decimal(std::string_view input) noexcept {
  // keep shorthand such as -.5 dB and +2 usable in host text fields.
  const bool negative = input.starts_with('-');
  if (negative || input.starts_with('+')) {
    input.remove_prefix(1);
  }
  const auto digit = [](char ch) { return ch >= '0' && ch <= '9'; };
  if (input.empty() || input.size() >= CLAP_NAME_SIZE || input == "." ||
      (!digit(input.front()) && input.front() != '.')) {
    return std::nullopt;
  }
  while (input.size() > 1 && input.front() == '0' && digit(input[1])) {
    input.remove_prefix(1);
  }

  char buffer[CLAP_NAME_SIZE + 2];
  char* end = buffer;
  if (input.front() == '.') {
    *end++ = '0';
  }
  end = std::copy(input.begin(), input.end(), end);
  if (input.back() == '.') {
    *end++ = '0';
  }
  *end = '\0';

  yyjson_val number{};
  if (yyjson_read_number(buffer, &number, YYJSON_READ_NOFLAG, nullptr, nullptr) != end) {
    return std::nullopt;
  }
  const double value = yyjson_get_num(&number);
  return negative ? -value : value;
}

bool CLAP_ABI
parse(const clap_plugin_t* self, clap_id id, const char* text, double* out) noexcept {
  const auto* p = get(self).session.current().find(id);
  if (!p || !text || !out) {
    return false;
  }

  std::string_view input(text);
  while (input.starts_with(' ')) {
    input.remove_prefix(1);
  }
  while (input.ends_with(' ')) {
    input.remove_suffix(1);
  }
  const auto options = p->display->choices;
  if (!options.empty()) {
    const auto start = p->field->minimum;
    const auto find = [&](std::string_view name) {
      return std::find(options.begin(), options.end(), name);
    };
    if (const auto stop = find(input); stop != options.end()) {
      *out = p->to_host(start + double(stop - options.begin()));
      return true;
    }

    if (!p->field->discrete && input.ends_with('%')) {
      const auto space = input.rfind(' ');
      if (space == input.npos) {
        return false;
      }
      const auto target = find(input.substr(0, space));
      const auto amount = decimal(input.substr(space + 1, input.size() - space - 2));
      if (target == options.begin() || target == options.end() || !amount || *amount < 0 ||
          *amount > 100) {
        return false;
      }
      const auto from = start + double(target - options.begin() - 1);
      *out = p->to_host(from + *amount / 100);
      return true;
    }
  }

  const auto unit = p->display->unit;
  if (input.ends_with(unit)) {
    input.remove_suffix(unit.size());
  }
  while (input.ends_with(' ')) {
    input.remove_suffix(1);
  }

  const auto x = decimal(input);
  if (!x || !accepts(*p->field, *x)) {
    return false;
  }
  *out = p->to_host(*x);
  return true;
}
} // namespace

const clap_plugin_params_t parameters{count, info, value, format, parse, flush};
} // namespace knf::clap
