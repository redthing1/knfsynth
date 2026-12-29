#pragma once

#include "knf/player/program.hpp"

#include <atomic>
#include <memory>
#include <string>

namespace knf::host {

struct presentation {
  std::string_view name, unit;
  std::span<const std::string_view> choices;
  unsigned digits{};
  bool log{};
  double center_scale{};
};

// the host owns a stable lane. the patch binds it to one physical control.
struct parameter {
  unsigned id{};
  std::string label;
  node_id node{};
  const port_info* field{};
  unsigned port{};
  const presentation* display{};

  // the shared cell always holds the patch value. playback only reads or
  // writes the cell and never owns a reference to the graph that created it.
  using binding = std::shared_ptr<std::atomic<double>>;
  binding value;

  parameter() = default;
  parameter(unsigned, node_id, module_kind, const port_info&, const player::program&);

  const port_info& domain() const noexcept;
  double to_host(double actual) const noexcept;
  double from_host(double position) const noexcept;

  double read() const noexcept {
    return value ? value->load(std::memory_order_relaxed) : field->initial;
  }

  void write(double next) noexcept {
    value->store(next, std::memory_order_relaxed);
  }

  player::edit current() const noexcept {
    return {node, port, stroke::shared, read()};
  }

private:
  double low{}, extent{};
  double coordinate(double) const noexcept;
};

} // namespace knf::host
