#pragma once

#include "knf/patch/catalog.hpp"

#include <array>
#include <cstdint>
#include <memory>
#include <span>
#include <variant>
#include <vector>

namespace knf {
using mode_levels = std::array<double, limits::modes>;
using harmonic_frames = std::array<std::array<double, limits::harmonics>, 2>;

enum class articulation : std::uint8_t { hit, rest, tie };

struct repeat_step {
  int pitch{};
  unsigned gate{70};
  unsigned accent{100};
  articulation action{articulation::hit};
};

using repeat_grid = std::array<repeat_step, limits::repeat_steps>;

struct recording {
  node_id id{};
  double rate{};
  std::vector<float> audio;
};

// share immutable material across layers and compiled sounds. rendering borrows
// the samples without copying or touching the reference count.
using recording_ptr = std::shared_ptr<const recording>;

struct noise_field {
  static constexpr const auto& edges = catalog::band_edges;

  struct frame {
    double at{};
    std::array<double, edges.size() - 1> bands{};
  };

  std::vector<frame> frames;
};

struct partial_bank {
  static constexpr unsigned capacity = limits::partials;

  struct point {
    double at{};
    std::vector<double> levels, phases;
  };

  std::vector<point> points;
  std::vector<double> offsets;
  std::vector<std::uint8_t> group;
};

using drawing_data = std::variant<
    std::monostate,
    harmonic_frames,
    repeat_grid,
    mode_levels,
    recording_ptr,
    noise_field,
    partial_bank>;
bool valid_drawing(module_kind, const drawing_data&) noexcept;
} // namespace knf
