#pragma once

#include "knf/patch/catalog.hpp"
#include "knf/patch/wavetable.hpp"

#include <array>
#include <cstdint>
#include <memory>
#include <span>
#include <type_traits>
#include <utility>
#include <variant>
#include <vector>

namespace knf {
using mode_values = std::array<double, limits::modes>;

struct mode_shape {
  static constexpr mode_values ones() {
    mode_values values;
    values.fill(1.);
    return values;
  }

  mode_values levels{}, cents{}, lengths = ones(), group = ones();

  bool operator==(const mode_shape&) const = default;
};

struct harmonic_frames {
  using row = std::array<double, limits::harmonics>;

  std::array<row, 2> tones{};
  row pace{};

  bool operator==(const harmonic_frames&) const = default;
};

enum class articulation : std::uint8_t { hit, rest, tie };

struct held_value {
  node_id target;
  double value;
};

struct repeat_step {
  int pitch{};
  unsigned gate{70};
  unsigned accent{100};
  articulation action{articulation::hit};

  // empty follows the running order. ranks count from the bottom (+) or top (−).
  std::variant<std::monostate, key_order, int> pick{};
  int offset{};
  std::vector<held_value> holds{};

  static bool valid_rank(double) noexcept;
};

using repeat_grid = std::array<repeat_step, limits::repeat_steps>;

struct recording {
  // Sounding readers can survive a document change. Only a shared recording
  // keeps its identity, even if both documents call their first take "1".
  static node_id next_id() noexcept;
  node_id id = next_id();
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

struct contact_pattern {
  std::vector<contact_point> points;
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
  // time to fall 60 dB, in ms. zero (or an absent array) sustains.
  std::vector<double> rings;
};

// check drawings before sharing. the immutable handle can
// then move between programs and strokes without walking the data again.
template <typename T> class checked_shape {
  material_ptr<T> value;

public:
  explicit checked_shape(T&&);

  const T* get() const noexcept {
    return value.get();
  }
};

template <typename T>
using drawing_ptr =
    std::conditional_t<std::is_same_v<T, recording>, recording_ptr, checked_shape<T>>;

// checking a parked engine or the inactive side requires a valid source,
// while only a program about to play needs all of its rendered bands.
using table_recipe = material_ptr<wavetable::preparation>;

using drawing_data = std::variant<
    std::monostate,
    drawing_ptr<harmonic_frames>,
    drawing_ptr<repeat_grid>,
    drawing_ptr<contour_shape>,
    drawing_ptr<mode_shape>,
    recording_ptr,
    drawing_ptr<noise_field>,
    drawing_ptr<contact_pattern>,
    drawing_ptr<partial_bank>,
    drawing_ptr<wavetable>,
    table_recipe>;

template <typename T> drawing_data make_drawing(T value) {
  return checked_shape<T>(std::move(value));
}

template <typename T> const T& drawing_as(const drawing_data& drawing) noexcept {
  return *std::get<drawing_ptr<T>>(drawing).get();
}

bool valid_drawing(module_kind, const drawing_data&) noexcept;
} // namespace knf
