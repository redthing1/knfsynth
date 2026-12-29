#pragma once

#include "knf/dsp/effects/dynamics.hpp"
#include "knf/dsp/effects/feedback.hpp"
#include "knf/patch/module.hpp"

#include <memory>

namespace knf::dsp {

struct trail_grid {
  static constexpr unsigned bands = std::size(catalog::trail_bands);
  static constexpr unsigned steps = catalog::trail_steps;
  unsigned octaves;
  double spacing;
  std::array<unsigned, bands> step;

  trail_grid(const control_values&, double rate, double bpm) noexcept;
  double edge(unsigned band, double rate) const noexcept;
};

class trails {
  struct storage;
  std::unique_ptr<storage> data;

public:
  trails();
  ~trails();
  trails(trails&&) noexcept;
  trails& operator=(trails&&) noexcept;
  void reset() noexcept;
  trail_meter take_meter() noexcept;
  void freeze(bool down) noexcept;
  bool frozen() const noexcept;
  unsigned loop_frames() const noexcept;
  void run(
      const control_values&,
      double rate,
      double bpm,
      stereo_block,
      feedback_path* path = nullptr,
      unsigned outlet = 0
  ) noexcept;
};

} // namespace knf::dsp
