#pragma once

#include "knf/patch/catalog.hpp"

#include <array>
#include <cstdint>
#include <memory>
#include <span>
#include <utility>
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

// graphs share immutable drawings. a live edit swaps handles, and the host
// retires the previous material outside the audio callback.
template <typename T> using material_ptr = std::shared_ptr<const T>;
using recording_ptr = material_ptr<recording>;

struct contour_shape {
  struct point {
    double at{}, level{}, bend{};
  };

  // the release starts at the level reached when the player lets go.
  std::vector<point> held, release;
  unsigned loop{};
};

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
    material_ptr<harmonic_frames>,
    material_ptr<repeat_grid>,
    material_ptr<contour_shape>,
    material_ptr<mode_levels>,
    recording_ptr,
    material_ptr<noise_field>,
    material_ptr<partial_bank>>;

template <typename T> drawing_data make_drawing(T value) {
  return std::make_shared<const T>(std::move(value));
}

template <typename T> const T& drawing_as(const drawing_data& drawing) noexcept {
  return *std::get<material_ptr<T>>(drawing);
}

bool valid_drawing(module_kind, const drawing_data&) noexcept;
} // namespace knf
