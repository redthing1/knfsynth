#pragma once

#include "knf/dsp/effects/feedback.hpp"
#include "knf/patch/catalog.hpp"

#include <array>
#include <memory>

namespace knf::dsp {

// A shoebox room. The first six returns travel straight from the
// source to a wall and then to the listener, outside the diffuse loop.
struct room_stage {
  struct point {
    double x{}, y{};
  };

  struct reflection {
    unsigned delay{};
    double left{}, right{};

    bool operator==(const reflection&) const = default;
  };

  static constexpr unsigned walls = 4, surfaces = std::size(catalog::room_faces);
  static_assert(surfaces == walls + 2);
  using arrivals = std::array<reflection, surfaces>;
  static constexpr point listener{.5, .84};
  static constexpr point reach{.44, .76};
  double length_ms, separation;
  point source;
  std::array<point, walls> contacts{};
  arrivals early{};

  room_stage(const control_values&, double rate, unsigned lead) noexcept;
};

// the same arrival times and decay targets drive the small editor plot.
struct room_response {
  static constexpr unsigned paths = 8;
  static constexpr unsigned stages = 4;

  struct loss {
    double bass, mid, high;
    bool operator==(const loss&) const = default;
  };

  struct material {
    double level, highs;
    bool operator==(const material&) const = default;
  };

  using finishes = std::array<material, room_stage::surfaces>;

  finishes surfaces;
  std::array<loss, paths> attenuation;
  double bass_step, high_step;
  std::array<unsigned, paths> flight;
  std::array<stereo_levels, stages> diffusion;
  unsigned lead;
  double bass, decay, treble, rise{};
  double early_level, late_level;
  room_stage stage;

  room_response(const control_values&, double sample_rate) noexcept;
  double decay_at(double frequency, double sample_rate) const noexcept;
};

class room {
  struct storage;
  std::unique_ptr<storage> data;

public:
  static constexpr unsigned early_outlet = feedback_path::outlet + 1;
  static constexpr unsigned late_outlet = early_outlet + 1;
  static constexpr unsigned first_surface = late_outlet + 1;

  room();
  ~room();
  room(room&&) noexcept;
  room& operator=(room&&) noexcept;
  void freeze(bool down) noexcept;
  bool frozen() const noexcept;
  void reset() noexcept;
  void run(
      const control_values&,
      double rate,
      stereo_block,
      feedback_path* path = nullptr,
      unsigned outlet = 0
  ) noexcept;
};

} // namespace knf::dsp
