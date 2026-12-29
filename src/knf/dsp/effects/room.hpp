#pragma once

#include "knf/dsp/effects/feedback.hpp"
#include "knf/patch/catalog.hpp"

#include <array>
#include <memory>

namespace knf::dsp {

// the same arrival times and decay targets drive the small editor plot.
struct room_response {
  static constexpr unsigned paths = 8;
  static constexpr unsigned stages = 4;
  std::array<unsigned, paths> flight;
  std::array<stereo_levels, stages> diffusion;
  unsigned lead;
  double decay, treble, rise{};

  room_response(const control_values&, double sample_rate) noexcept;
};

class room {
  struct storage;
  std::unique_ptr<storage> data;

public:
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
