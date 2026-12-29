#pragma once

#include "knf/dsp/effects/stereo.hpp"

#include <memory>

namespace knf::dsp {

// A finite cluster of reflections. Even in a feedback path the
// diffuser itself has no recirculation.
class diffuser {
  struct network;
  std::unique_ptr<network> data;

public:
  diffuser();
  ~diffuser();
  diffuser(diffuser&&) noexcept;
  diffuser& operator=(diffuser&&) noexcept;
  void reset() noexcept;
  void run(const control_values&, double rate, stereo_block) noexcept;
  static unsigned length(const control_values&, double rate) noexcept;
};

} // namespace knf::dsp
