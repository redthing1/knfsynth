#pragma once
#include "knf/patch/catalog.hpp"
#include "knf/patch/material.hpp"

#include <bitset>
#include <optional>

namespace knf {

bool accepts(const port_info& port, double value) noexcept;

struct module_view {
  const control_values& values;
  const drawing_data& drawing;

  module_kind kind() const noexcept {
    return values.kind();
  }
};

enum class source_port { full, band, rest };

constexpr bool has_band(module_kind kind) noexcept {
  return kind == module_kind::bank || kind == module_kind::wave || kind == module_kind::table;
}

enum class stroke { shared, main, alternate };

// shared values remain editable after an exception. A local change owns only
// its port (or drawing), so clearing it rejoins the current shared value.
class module_spec {
  struct local_settings {
    control_values values;
    std::bitset<limits::ports> mask;
    drawing_data drawing;
  };

  std::vector<local_settings> strokes;

public:
  node_id id;
  control_values base;
  drawing_data drawing;

  explicit module_spec(module_kind model, node_id identity = 0)
      : id(identity), base(defaults(model)) {}

  module_kind kind() const noexcept {
    return base.kind();
  }

  bool valid() const noexcept;

  bool has_strokes() const noexcept {
    return !strokes.empty();
  }

  void enable_strokes();
  void prepare_tables();
  std::optional<double> stored(unsigned port_index, stroke) const noexcept;
  bool set(unsigned port_index, stroke, std::optional<double> value) noexcept;
  bool exchange_drawing(stroke, drawing_data&) noexcept;

  bool set_drawing(stroke scope, drawing_data data) noexcept {
    return exchange_drawing(scope, data);
  }

  const control_values& values(stroke scope) const noexcept;
  const drawing_data& shape(stroke scope) const noexcept;
};

} // namespace knf
