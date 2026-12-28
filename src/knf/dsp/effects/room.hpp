#pragma once

#include "knf/dsp/effects/stereo.hpp"
#include "knf/patch/catalog.hpp"

#include <array>
#include <memory>

namespace knf::dsp {

// the same arrival times and decay targets drive the small editor plot.
struct room_response {
  static constexpr unsigned paths = 8;
  std::array<unsigned, paths> flight;
  unsigned lead;
  double decay, treble;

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
  void reset() noexcept;
  void run(const control_values&, double sample_rate, stereo_block) noexcept;
};

} // namespace knf::dsp
